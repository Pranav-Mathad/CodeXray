#!/usr/bin/env python3
"""Can linking be fully language-neutral?  One extractor and one linker for every language.

The ONLY per-language input is the off-the-shelf grammar chosen by file extension.
 - what is an import / a definition / a name is derived from the grammar's own node-kind names by regex
 - linking rule 1: an import's text is matched against file paths by longest shared path ending
 - linking rule 2: a name that is defined in another file of the same folder
 - linking rule 3 (optional, labelled approximate): a name defined in exactly one file of the project
Compared against the language-specific linkers from the earlier probes.
Usage: python -I neutral_probe.py <repo_dir> <java|php|ts> [prod_prefix]
"""
import os
import re
import subprocess
import sys
import time
from collections import Counter, defaultdict
from multiprocessing import Pool

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # trusted scripts dir only
import parse_bench as pb  # noqa: E402
import stage5_probe as s5  # noqa: E402
import universal_probe as up  # noqa: E402
from tree_sitter import Language, Parser, Query, QueryCursor  # noqa: E402

IMP_RE = re.compile(r"import|include|require|namespace_use|^use_declaration$|using")
ID_RE = re.compile(r"identifier$|^name$")
DEF_RE = re.compile(r"^(abstract_)?(class|interface|trait|enum|record|struct|annotation_type|type_alias)_(declaration|definition|specifier|item)$")
FOLDER_FILES = {"index", "__init__", "mod"}
_st = {}


def grammars():
    import tree_sitter_java as tsj
    import tree_sitter_php as tsp
    import tree_sitter_typescript as tsts
    g = {".java": tsj.language(), ".php": tsp.language_php(), ".ts": tsts.language_typescript(), ".tsx": tsts.language_tsx()}
    try:
        import tree_sitter_python as tspy
        g[".py"] = tspy.language()
    except ImportError:
        pass
    return g


def init():
    for ext, ptr in grammars().items():
        lang = Language(ptr)
        kinds = sorted({lang.node_kind_for_id(i) for i in range(lang.node_kind_count) if lang.node_kind_is_named(i)})
        pats = []
        for k in kinds:
            if k.startswith("_"):
                continue
            cand = []
            if IMP_RE.search(k):
                cand.append(f"({k}) @imp")
            if ID_RE.search(k):
                cand.append(f"({k}) @id")
            if DEF_RE.search(k):
                cand.append(f"({k} name: (_) @def)")
            for c in cand:
                try:
                    Query(lang, c); pats.append(c)
                except Exception:  # noqa: BLE001
                    pass
        _st[ext] = (Parser(lang), Query(lang, "\n".join(pats)))


def work(args):
    root, rel = args
    ext = os.path.splitext(rel)[1]
    parser, query = _st[ext]
    src = open(os.path.join(root, rel), "rb").read()
    caps = QueryCursor(query).captures(parser.parse(src).root_node)
    imps, last_end = [], -1
    for n in sorted(caps.get("imp", []), key=lambda n: (n.start_byte, -n.end_byte)):
        if n.start_byte >= last_end:  # outermost only
            imps.append(src[n.start_byte:n.end_byte].decode("utf-8", "replace")); last_end = n.end_byte
    return {"path": rel, "imps": imps,
            "ids": list({src[n.start_byte:n.end_byte].decode("utf-8", "replace") for n in caps.get("id", [])}),
            "defs": list({src[n.start_byte:n.end_byte].decode("utf-8", "replace") for n in caps.get("def", [])})}


def tokens(text):
    """Import text -> list of (segments, is_relative_path)."""
    out = []
    quoted = re.findall(r"['\"]([^'\"\n]+)['\"]", text)
    if quoted:
        for q in quoted:
            out.append((q, True) if q.startswith(".") else ([s for s in q.split("/") if s], False))
        return out
    text = re.sub(r"\s+as\s+\w+", "", text)
    m = re.search(r"([\w\\.:/]+?)(?:\\|\.|::|/)\{([^}]*)\}", text)
    parts = [m.group(1) + "." + x.strip() for x in m.group(2).split(",") if x.strip()] if m else [text]
    for p in parts:
        for t in re.findall(r"[A-Za-z_]\w*(?:(?:\.|\\|::|/)[A-Za-z_*]\w*)+", p):
            segs = [s for s in re.split(r"\.|\\|::|/", t) if s and s != "*"]
            if len(segs) >= 2:
                out.append((segs, False))
    return out


def link(files, all_paths):
    noext = {}
    by_last = defaultdict(list)
    for p in all_paths:
        base, _ = os.path.splitext(p)
        segs = base.split("/")
        noext[base] = p
        by_last[segs[-1]].append((segs, p))
        if segs[-1] in FOLDER_FILES and len(segs) > 1:
            by_last[segs[-2]].append((segs[:-1], p))
            noext.setdefault("/".join(segs[:-1]), p)
    defs_in_dir = defaultdict(lambda: defaultdict(set))
    where = defaultdict(set)
    for f in files:
        d = os.path.dirname(f["path"])
        for n in f["defs"]:
            defs_in_dir[d][n].add(f["path"]); where[n].add(f["path"])
    e_imp, e_dir, e_uniq = set(), set(), set()
    stats = Counter()
    for f in files:
        path = f["path"]; d = os.path.dirname(path); dsegs = d.split("/")
        for text in f["imps"]:
            for tok, rel in tokens(text):
                if rel:
                    base = os.path.normpath(os.path.join(d, tok))
                    t = noext.get(base) or noext.get(os.path.splitext(base)[0])
                    stats["relative_hit" if t else "relative_miss"] += 1
                    if t and t != path:
                        e_imp.add((path, t))
                    continue
                best = None
                for drop in (0, 1, 2):
                    segs = tok[:len(tok) - drop]
                    if len(segs) < 2:
                        break
                    variants = [segs] + ([segs[:-1] + [os.path.splitext(segs[-1])[0]]] if "." in segs[-1] else [])
                    cands = []
                    for v in variants:
                        for fs, p in by_last.get(v[-1], []):
                            k = 0
                            while k < min(len(v), len(fs)) and v[-1 - k] == fs[-1 - k]:
                                k += 1
                            if k >= 2 or k == len(v):
                                cands.append((k, len(os.path.commonprefix([dsegs, fs[:-1]])), p))
                    if cands:
                        cands.sort(reverse=True)
                        if len(cands) == 1 or cands[0][:2] > cands[1][:2] or cands[0][0] == len(segs):
                            best = cands[0][2]
                        break
                stats["import_hit" if best else "import_outside_or_miss"] += 1
                if best and best != path:
                    e_imp.add((path, best))
        own = set(f["defs"])
        for n in f["ids"]:
            if n in own:
                continue
            c = defs_in_dir[d].get(n)
            if c:
                e_dir.update((path, t) for t in c if t != path)
            elif len(where.get(n, ())) == 1:
                t = next(iter(where[n]))
                if t != path:
                    e_uniq.add((path, t))
    return e_imp, e_dir, e_uniq, stats


def py_baseline(root, targets):
    """Language-specific Python linker (stdlib ast) used only as the yardstick for the neutral linker."""
    import ast
    have = set(targets)

    def mod_file(parts):
        base = "/".join(parts)
        return base + ".py" if base + ".py" in have else (base + "/__init__.py" if base + "/__init__.py" in have else None)

    edges = set()
    for rel in targets:
        try:
            tree = ast.parse(open(os.path.join(root, rel), "rb").read())
        except SyntaxError:
            continue
        pkg = rel.split("/")[:-1]
        for n in ast.walk(tree):
            if isinstance(n, ast.Import):
                for a in n.names:
                    t = mod_file(a.name.split("."))
                    if t and t != rel:
                        edges.add((rel, t))
            elif isinstance(n, ast.ImportFrom):
                base = (pkg[:len(pkg) - (n.level - 1)] if n.level else []) + (n.module.split(".") if n.module else [])
                if n.level == 0 and not n.module:
                    continue
                for a in n.names:
                    t = mod_file(base + [a.name]) or mod_file(base)
                    if t and t != rel:
                        edges.add((rel, t))
    return edges


def main():
    root, lang = sys.argv[1], sys.argv[2]
    prefix = sys.argv[3] if len(sys.argv) > 3 else ""
    ls = [p for p in subprocess.run(["git", "-C", root, "ls-files", "-z"], capture_output=True).stdout.decode().split("\0") if p]
    exts = {"java": (".java",), "php": (".php",), "ts": (".ts", ".tsx"), "py": (".py",)}[lang]
    targets = [p for p in ls if p.endswith(exts) and not p.endswith(".d.ts")]
    t0 = time.perf_counter()
    with Pool(os.cpu_count(), initializer=init) as pool:
        res = pool.map(work, [(root, p) for p in targets], chunksize=32)
    t_read = time.perf_counter() - t0
    t0 = time.perf_counter()
    e_imp, e_dir, e_uniq, stats = link(res, targets)
    t_link = time.perf_counter() - t0

    if lang == "java":
        with Pool(os.cpu_count(), initializer=pb.init) as pool:
            pres = pool.map(pb.work, [(root, p) for p in targets], chunksize=64)
        precise = set(pb.resolve_java(pres)["_edges"])
        prod = [p for p in targets if s5.split(p) and "/resources/" not in p]
        _, mod = s5.module_rule(prod)
    elif lang == "php":
        with Pool(os.cpu_count(), initializer=up.php_init) as pool:
            pres = pool.map(up.php_work, [(root, p) for p in targets], chunksize=64)
        _, precise = up.php_resolve(pres)
        prod = [p for p in targets if p.startswith("src/") and not re.search(r"/[Tt]ests?/|/Resources/app/", p)]
        _, mod = up.dir_module_rule(prod)
    elif lang == "py":
        precise = py_baseline(root, targets)
        prod = [p for p in targets if p.startswith(prefix) and not re.search(r"/tests?/", p)]
        _, mod = up.dir_module_rule(prod)
    else:
        with Pool(os.cpu_count(), initializer=pb.init) as pool:
            pres = pool.map(pb.work, [(root, p) for p in targets], chunksize=64)
        precise = set(pb.resolve_ts(pres, root, set(ls))["_edges"])
        prod = [p for p in targets if p.startswith(prefix) and not re.search(r"\.spec\.|\.test\.|/test/|/__tests__/|/fixtures?/", p)]
        _, mod = up.dir_module_rule(prod)
    ps = set(prod)

    def keep(es):
        return {(a, b) for a, b in es if a in ps and b in ps}

    precise, e_imp, e_dir, e_uniq = keep(precise), keep(e_imp), keep(e_dir), keep(e_uniq)
    print(f"=== {os.path.basename(root)} [{lang}] files {len(targets)} | neutral read {t_read:.1f}s, link {t_link:.1f}s | "
          f"production files {len(prod)} | language-specific links {len(precise)}")
    print("  import texts:", dict(stats))
    up.compare("rule 1: imports by path ending", precise, e_imp, mod)
    up.compare("rules 1+2: + same-folder names", precise, e_imp | e_dir, mod)
    up.compare("rules 1+2+3: + unique names", precise, e_imp | e_dir | e_uniq, mod)
    extra = sorted((e_imp | e_dir) - precise)[:3]
    missed = sorted(precise - (e_imp | e_dir))[:3]
    print("  sample neutral-only:", [(os.path.basename(a), os.path.basename(b)) for a, b in extra])
    print("  sample missed      :", [(os.path.basename(a), os.path.basename(b)) for a, b in missed])


if __name__ == "__main__":
    main()
