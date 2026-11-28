#!/usr/bin/env python3
"""Stage 2 feasibility probe: tree-sitter parse speed and build-free reference resolution on one snapshot.

Usage: python -I parse_bench.py <repo_dir> [workers]
Only reads files; never executes anything from the repository.
"""
import json
import os
import re
import subprocess
import sys
import time
from collections import Counter, defaultdict
from multiprocessing import Pool

import tree_sitter_java as tsj
import tree_sitter_typescript as tsts
from tree_sitter import Language, Parser, Query, QueryCursor

JAVA_Q = """
(package_declaration) @pkg
(import_declaration) @import
(class_declaration name: (identifier) @decl)
(interface_declaration name: (identifier) @decl)
(enum_declaration name: (identifier) @decl)
(record_declaration name: (identifier) @decl)
(annotation_type_declaration name: (identifier) @decl)
(type_parameter (type_identifier) @tparam)
(type_identifier) @typeuse
(marker_annotation name: (identifier) @anno)
(annotation name: (identifier) @anno)
(method_invocation object: (identifier) @objid)
(field_access object: (identifier) @objid)
(method_reference . (identifier) @objid)
(method_declaration) @method
(constructor_declaration) @method
"""
TS_Q = """
(import_statement source: (string (string_fragment) @src))
(export_statement source: (string (string_fragment) @src))
(call_expression function: (import) arguments: (arguments (string (string_fragment) @dyn)))
(class_declaration) @decl
(function_declaration) @fn
(method_definition) @fn
"""
DECL_KINDS = {"class_declaration", "interface_declaration", "enum_declaration", "record_declaration",
              "annotation_type_declaration"}
_state = {}


def init():
    for name, lang in (("java", Language(tsj.language())), ("ts", Language(tsts.language_typescript())),
                       ("tsx", Language(tsts.language_tsx()))):
        _state[name] = (Parser(lang), Query(lang, JAVA_Q if name == "java" else TS_Q))


def has_error(node):
    return node.has_error


def work(args):
    root, rel = args
    ext = rel.rsplit(".", 1)[-1]
    parser, query = _state["java" if ext == "java" else ext]
    with open(os.path.join(root, rel), "rb") as fh:
        src = fh.read()
    t0 = time.perf_counter()
    tree = parser.parse(src)
    t_parse = time.perf_counter() - t0
    caps = QueryCursor(query).captures(tree.root_node)
    out = {"path": rel, "lang": ext, "bytes": len(src), "lines": src.count(b"\n") + 1,
           "error": tree.root_node.has_error, "t_parse": t_parse}

    def txt(n):
        return src[n.start_byte:n.end_byte].decode("utf-8", "replace")

    if ext == "java":
        pkg = ""
        for n in caps.get("pkg", []):
            pkg = re.sub(r"^package\s+|;\s*$|\s", "", txt(n))
        imports = []
        for n in caps.get("import", []):
            t = re.sub(r"\s+", " ", txt(n)).strip().rstrip(";").strip()
            static = t.startswith("import static ")
            name = t.replace("import static ", "").replace("import ", "").strip()
            imports.append((name, static))
        decls = []
        for n in caps.get("decl", []):
            chain, p = [txt(n)], n.parent.parent
            while p is not None:
                if p.type in DECL_KINDS:
                    nm = p.child_by_field_name("name")
                    if nm is not None:
                        chain.append(txt(nm))
                p = p.parent
            decls.append(".".join(reversed(chain)))
        tparams = {txt(n) for n in caps.get("tparam", [])}
        uses, scoped = Counter(), Counter()
        for n in caps.get("typeuse", []):
            t = txt(n)
            if t == "var":
                continue
            par = n.parent
            if par is not None and par.type == "scoped_type_identifier":
                top = par
                while top.parent is not None and top.parent.type == "scoped_type_identifier":
                    top = top.parent
                if top.end_byte == n.end_byte:  # count each qualified name once (at its last segment)
                    scoped[re.sub(r"\s|@\w+", "", txt(top))] += 1
                continue
            uses[t] += 1
        annos = Counter(txt(n) for n in caps.get("anno", []))
        objs = Counter(t for t in (txt(n) for n in caps.get("objid", [])) if t[:1].isupper())
        out.update(pkg=pkg, imports=imports, decls=decls, tparams=sorted(tparams), uses=dict(uses),
                   annos=dict(annos), objs=dict(objs), scoped=dict(scoped),
                   methods=[(n.start_point[0] + 1, n.end_point[0] + 1) for n in caps.get("method", [])])
    else:
        out.update(specs=[txt(n) for n in caps.get("src", [])], dyn=[txt(n) for n in caps.get("dyn", [])],
                   n_decl=len(caps.get("decl", [])), n_fn=len(caps.get("fn", [])))
    return out


JAVA_LANG = set("""Object String Integer Long Double Float Boolean Byte Short Character Void Number Math
StringBuilder StringBuffer System Thread Runnable Exception RuntimeException Error Throwable Iterable
Comparable Class Enum Record Override Deprecated SuppressWarnings FunctionalInterface SafeVarargs
IllegalArgumentException IllegalStateException NullPointerException UnsupportedOperationException
InterruptedException ClassNotFoundException NumberFormatException IndexOutOfBoundsException
ArithmeticException ClassCastException CloneNotSupportedException SecurityException AssertionError
StackTraceElement CharSequence AutoCloseable Cloneable Process ProcessBuilder Runtime ThreadLocal
InheritableThreadLocal Appendable StackOverflowError OutOfMemoryError NoSuchFieldException
NoSuchMethodException ReflectiveOperationException ArrayIndexOutOfBoundsException Readable StrictMath
ClassLoader Package Module InstantiationException IllegalAccessException ExceptionInInitializerError
LinkageError NoClassDefFoundError VirtualMachineError StringIndexOutOfBoundsException NegativeArraySizeException
ArrayStoreException EnumConstantNotPresentException TypeNotPresentException ScopedValue StackWalker""".split())


def resolve_java(files):
    index = defaultdict(list)  # fqn -> [path]
    for f in files:
        for d in f["decls"]:
            index[(f["pkg"] + "." if f["pkg"] else "") + d].append(f["path"])
    cats_pairs, cats_uses = Counter(), Counter()
    edges = set()
    unresolved_names = Counter()
    for f in files:
        pkg = f["pkg"]
        own = {d.split(".")[-1] for d in f["decls"]}
        single = {}
        wild, static_wild = [], []
        for name, static in f["imports"]:
            if name.endswith(".*"):
                (static_wild if static else wild).append(name[:-2])
            elif static:
                owner = name.rsplit(".", 1)[0]  # import static a.b.C.member -> depends on a.b.C
                single.setdefault(owner.rsplit(".", 1)[-1], owner)
                single.setdefault(name.rsplit(".", 1)[-1], name)  # static-imported nested type
            else:
                single[name.rsplit(".", 1)[-1]] = name
        tparams = set(f["tparams"])
        names = Counter(f["uses"])
        names.update(f["annos"])
        for k, v in f["objs"].items():
            names[k] += v
        qualified = {}
        for q, n in f["scoped"].items():
            first = q.split(".")[0]
            if q in index:
                cats_pairs["qualified_in_repo"] += 1; cats_uses["qualified_in_repo"] += n
                for p in index[q]:
                    if p != f["path"]:
                        edges.add((f["path"], p))
            elif first[:1].islower():
                cats_pairs["qualified_external"] += 1; cats_uses["qualified_external"] += n
            else:
                names[first] += n  # Outer.Inner: resolve the outer name by the normal rules
        for name, n in names.items():
            cat, target = None, None
            if name in tparams and name not in single:
                cat = "type_parameter"
            elif name in own:
                cat = "same_file"
            elif name in single:
                fqn = single[name]
                if fqn in index:
                    cat, target = "import_in_repo", fqn
                else:
                    cat = "import_external"
            elif (pkg + "." + name if pkg else name) in index:
                cat, target = "same_package", (pkg + "." + name if pkg else name)
            else:
                for w in wild + static_wild:
                    if w + "." + name in index:
                        cat, target = "wildcard_in_repo", w + "." + name
                        break
                if cat is None:
                    if name in JAVA_LANG:
                        cat = "java_lang"
                    elif wild or static_wild:
                        cat = "unresolved_wildcard_present"
                    else:
                        cat = "unresolved"
            cats_pairs[cat] += 1
            cats_uses[cat] += n
            if target:
                for p in index[target]:
                    if p != f["path"]:
                        edges.add((f["path"], p))
            if cat.startswith("unresolved"):
                unresolved_names[name] += 1
    dup = {k: v for k, v in index.items() if len(v) > 1}
    return {"fqn_declared": len(index), "fqn_declared_in_multiple_files": len(dup),
            "name_per_file_pairs": dict(cats_pairs), "name_occurrences": dict(cats_uses),
            "file_to_file_edges": len(edges), "_edges": sorted(edges),
            "top_unresolved": unresolved_names.most_common(25),
            "example_duplicates": [(k, sorted(set(v))) for k, v in dup.items() if len(set(v)) > 1][:5],
            "fqn_in_multiple_distinct_files": sum(1 for v in dup.values() if len(set(v)) > 1)}


def load_tsconfig(root):
    p = os.path.join(root, "tsconfig.json")
    if not os.path.exists(p):
        return {}
    raw = open(p, encoding="utf-8").read()
    raw = re.sub(r"^\s*//.*$", "", raw, flags=re.M)
    raw = re.sub(r",(\s*[}\]])", r"\1", raw)
    try:
        return json.loads(raw).get("compilerOptions", {}).get("paths", {})
    except Exception as e:  # noqa: BLE001
        print("tsconfig parse failed:", e)
        return {}


def resolve_ts(files, root, all_paths):
    paths = load_tsconfig(root)
    cats = Counter()
    edges = set()
    unresolved = Counter()
    exts = ["", ".ts", ".tsx", ".d.ts", ".js", ".mjs", "/index.ts", "/index.tsx", "/index.js"]

    def to_file(base):
        base = os.path.normpath(base)
        for e in exts:
            c = base + e
            if c in all_paths:
                return c
        if base.endswith(".js") and base[:-3] + ".ts" in all_paths:
            return base[:-3] + ".ts"
        return None

    for f in files:
        d = os.path.dirname(f["path"])
        for kind, specs in (("static", f["specs"]), ("dynamic", f["dyn"])):
            for s in specs:
                target = None
                if s.startswith("."):
                    target = to_file(os.path.join(d, s))
                    cat = "relative_resolved" if target else "relative_unresolved"
                else:
                    cat = "package_external"
                    for pat, subs in paths.items():
                        if pat.endswith("/*") and s.startswith(pat[:-1]):
                            cat = "alias_unresolved"
                            for sub in subs:
                                target = to_file(os.path.join(sub[:-1].lstrip("./"), s[len(pat) - 1:]))
                                if target:
                                    break
                            cat = "alias_resolved" if target else ("alias_to_build_output" if "dist" in subs[0]
                                                                   else "alias_unresolved")
                            break
                        if pat == s:
                            cat = "alias_to_build_output" if "dist" in subs[0] else "alias_exact"
                            break
                cats[kind + ":" + cat] += 1
                if target and target != f["path"]:
                    edges.add((f["path"], target))
                if cat.endswith("unresolved"):
                    unresolved[s] += 1
    return {"import_specifiers": dict(cats), "file_to_file_edges": len(edges), "_edges": sorted(edges),
            "top_unresolved": unresolved.most_common(15)}


def main():
    root = sys.argv[1]
    workers = int(sys.argv[2]) if len(sys.argv) > 2 else os.cpu_count()
    ls = subprocess.run(["git", "-C", root, "ls-files", "-z"], capture_output=True).stdout.decode().split("\0")
    all_paths = set(ls)
    targets = [p for p in ls if p.endswith((".java", ".ts", ".tsx")) and not p.endswith(".d.ts")]
    jobs = [(root, p) for p in targets]

    t0 = time.perf_counter()
    with Pool(workers, initializer=init) as pool:
        res = pool.map(work, jobs, chunksize=64)
    wall = time.perf_counter() - t0

    java = [r for r in res if r["lang"] == "java"]
    ts = [r for r in res if r["lang"] != "java"]
    summary = {
        "workers": workers, "files": len(res), "wall_seconds_parse_plus_extract": round(wall, 2),
        "cpu_seconds_parse_only": round(sum(r["t_parse"] for r in res), 2),
        "java": {"files": len(java), "lines": sum(r["lines"] for r in java),
                 "files_with_syntax_error": sum(r["error"] for r in java),
                 "methods": sum(len(r["methods"]) for r in java)},
        "ts": {"files": len(ts), "lines": sum(r["lines"] for r in ts),
               "files_with_syntax_error": sum(r["error"] for r in ts),
               "functions_methods": sum(r["n_fn"] for r in ts), "classes": sum(r["n_decl"] for r in ts)},
    }
    t0 = time.perf_counter()
    summary["java_resolution"] = resolve_java(java)
    summary["ts_resolution"] = resolve_ts(ts, root, all_paths)
    summary["java_resolution"].pop("_edges", None); summary["ts_resolution"].pop("_edges", None)
    summary["resolve_seconds"] = round(time.perf_counter() - t0, 2)
    summary["error_files_sample"] = [r["path"] for r in res if r["error"]][:15]
    print(json.dumps(summary, indent=1))


if __name__ == "__main__":
    main()
