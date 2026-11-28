#!/usr/bin/env python3
"""Language-independence probe.
  php  <repo>  : read a PHP codebase (namespace-based linking, same strategy as Java), then run the
                 Stage 5 boundary checks on it, then compare with the language-neutral linker.
  java <repo>  : compare the language-neutral linker with the import-based linker on a Java codebase.
Language-neutral linker = "a name used in file A is defined in exactly one file B" (no import rules at all).
Reads files only. Usage: python -I universal_probe.py php|java <repo_dir>
"""
import os
import re
import subprocess
import sys
import time
from collections import Counter, defaultdict
from multiprocessing import Pool

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # trusted scripts dir only
import networkx as nx  # noqa: E402
import parse_bench as pb  # noqa: E402
import stage5_probe as s5  # noqa: E402
from tree_sitter import Language, Parser, Query, QueryCursor  # noqa: E402

PHP_PATTERNS = [
    "(namespace_definition name: (namespace_name) @ns)",
    "(namespace_use_declaration) @use",
    "(class_declaration name: (name) @decl)", "(interface_declaration name: (name) @decl)",
    "(trait_declaration name: (name) @decl)", "(enum_declaration name: (name) @decl)",
    "(named_type (name) @ref)", "(named_type (qualified_name) @qref)",
    "(object_creation_expression (name) @ref)", "(object_creation_expression (qualified_name) @qref)",
    "(base_clause (name) @ref)", "(base_clause (qualified_name) @qref)",
    "(class_interface_clause (name) @ref)", "(class_interface_clause (qualified_name) @qref)",
    "(use_declaration (name) @ref)", "(use_declaration (qualified_name) @qref)",
    "(attribute (name) @ref)", "(attribute (qualified_name) @qref)",
    "(scoped_call_expression scope: (name) @ref)", "(scoped_call_expression scope: (qualified_name) @qref)",
    "(class_constant_access_expression . (name) @ref)", "(class_constant_access_expression . (qualified_name) @qref)",
    "(scoped_property_access_expression scope: (name) @ref)",
    "(method_declaration) @method", "(function_definition) @method",
]
_php = {}


def php_init():
    import tree_sitter_php as tsp
    lang = Language(tsp.language_php())
    ok, bad = [], []
    for p in PHP_PATTERNS:
        try:
            Query(lang, p); ok.append(p)
        except Exception:  # noqa: BLE001
            bad.append(p)
    _php["parser"], _php["query"], _php["bad"] = Parser(lang), Query(lang, "\n".join(ok)), bad


def php_work(args):
    root, rel = args
    src = open(os.path.join(root, rel), "rb").read()
    tree = _php["parser"].parse(src)
    caps = QueryCursor(_php["query"]).captures(tree.root_node)

    def txt(n):
        return src[n.start_byte:n.end_byte].decode("utf-8", "replace")

    ns = ""
    for n in caps.get("ns", [])[:1]:
        ns = re.sub(r"\s", "", txt(n))
    alias = {}
    for n in caps.get("use", []):
        if n.parent is not None and n.parent.type not in ("program", "namespace_definition", "compound_statement", "declaration_list"):
            continue
        t = re.sub(r"\s+", " ", txt(n)).strip().rstrip(";").strip()
        t = t[4:].strip() if t.startswith("use ") else t
        if t.startswith("function ") or t.startswith("const "):
            continue
        m = re.match(r"^(.*?)\\?\{(.*)\}$", t)
        items = [(m.group(1).strip("\\ ") + "\\" + x.strip()) for x in m.group(2).split(",") if x.strip()] if m else \
                [x.strip() for x in t.split(",") if x.strip()]
        for it in items:
            parts = re.split(r"\s+as\s+", it)
            fqn = parts[0].strip().lstrip("\\")
            alias[(parts[1].strip() if len(parts) > 1 else fqn.rsplit("\\", 1)[-1])] = fqn
    skip = {"self", "static", "parent"}
    return {"path": rel, "ns": ns, "alias": alias, "lines": src.count(b"\n") + 1, "error": tree.root_node.has_error,
            "decls": [txt(n) for n in caps.get("decl", [])],
            "refs": dict(Counter(t for t in (txt(n) for n in caps.get("ref", [])) if t not in skip)),
            "qrefs": dict(Counter(re.sub(r"\s", "", txt(n)) for n in caps.get("qref", []))),
            "n_methods": len(caps.get("method", [])), "bad": _php["bad"]}


def php_resolve(files):
    index = defaultdict(list)
    for f in files:
        for d in f["decls"]:
            index[(f["ns"] + "\\" if f["ns"] else "") + d].append(f["path"])
    cats, edges = Counter(), set()

    def hit(f, fqn, cat_in, cat_out):
        if fqn in index:
            cats[cat_in] += 1
            edges.update((f["path"], p) for p in index[fqn] if p != f["path"])
        else:
            cats[cat_out] += 1

    for f in files:
        ns, al, own = f["ns"], f["alias"], set(f["decls"])
        for name in f["refs"]:
            if name in own:
                cats["same_file"] += 1
            elif name in al:
                hit(f, al[name], "import_in_repo", "import_external")
            else:
                hit(f, (ns + "\\" + name) if ns else name, "same_namespace", "unresolved_or_builtin")
        for q in f["qrefs"]:
            if q.startswith("\\"):
                hit(f, q[1:], "qualified_in_repo", "qualified_external")
            else:
                first, _, rest = q.partition("\\")
                fqn = (al[first] + "\\" + rest) if first in al else ((ns + "\\" + q) if ns else q)
                hit(f, fqn, "qualified_in_repo", "qualified_external")
    return cats, edges


def neutral_edges(defs_by_file, names_by_file):
    """Language-neutral linker: unique-definition rule, then nearest-folder tie-break."""
    where = defaultdict(set)
    for path, names in defs_by_file.items():
        for n in names:
            where[n].add(path)
    uniq, near = set(), set()
    for path, names in names_by_file.items():
        d = path.split("/")[:-1]
        for n in names:
            c = where.get(n)
            if not c:
                continue
            c = c - {path}
            if len(where[n]) == 1 and c:
                t = next(iter(c)); uniq.add((path, t)); near.add((path, t))
            elif len(c) > 1 and path not in where[n]:
                scored = sorted(((len(os.path.commonprefix([d, x.split("/")[:-1]])), x) for x in c), reverse=True)
                if scored[0][0] > scored[1][0]:
                    near.add((path, scored[0][1]))
    return uniq, near


def compare(label, precise, cand, mod=None):
    inter = precise & cand
    line = f"  {label:<34} links {len(cand):>6} | correct {100*len(inter)/max(1,len(cand)):5.1f}% | found {100*len(inter)/max(1,len(precise)):5.1f}% of the precise links"
    if mod:
        pm = {(mod[a], mod[b]) for a, b in precise if a in mod and b in mod and mod[a] != mod[b]}
        cm = {(mod[a], mod[b]) for a, b in cand if a in mod and b in mod and mod[a] != mod[b]}
        line += f" | module-level: correct {100*len(pm & cm)/max(1,len(cm)):.1f}%, found {100*len(pm & cm)/max(1,len(pm)):.1f}%"
    print(line)


def dir_module_rule(files):
    segl = {p: p.split("/")[:-1] for p in files}
    common = []
    while True:
        c = Counter(s[len(common)] for s in segl.values() if len(s) > len(common) and s[:len(common)] == common)
        if not c or c.most_common(1)[0][1] < 0.9 * len(files):
            break
        common.append(c.most_common(1)[0][0])
    k0 = len(common)
    for k in range(1, 6):
        if len({tuple(s[k0:k0 + k]) for s in segl.values() if s[:k0] == common}) >= 8:
            break
    return f"folder depth {k} below '{'/'.join(common)}'", {p: ("/".join(s[k0:k0 + k]) or "(root)") if s[:k0] == common else "(other)" for p, s in segl.items()}


def boundary_checks(es, mod):
    w = Counter((mod[a], mod[b]) for a, b in es if mod[a] != mod[b])
    g = nx.DiGraph(); g.add_nodes_from(set(mod.values()))
    for (a, b), n in w.items():
        g.add_edge(a, b, w=n)
    n = g.number_of_nodes()
    comps = sorted((len(c) for c in nx.strongly_connected_components(g) if len(c) > 1), reverse=True)
    pairs = [(a, b) for a, b in g.edges if a < b and g.has_edge(b, a)]
    cheap = []
    for a, b in pairs:
        x, y = g[a][b]["w"], g[b][a]["w"]
        weak, strong, src, dst = (x, y, a, b) if x <= y else (y, x, b, a)
        if weak <= 3 and strong / weak >= 10:
            cheap.append((strong, weak, src, dst))
    print(f"  modules {n} | module links {g.number_of_edges()} | loop groups {comps[:4]} | two-way pairs {len(pairs)} | cheap loop-cuts {len(cheap)}")
    for strong, weak, src, dst in sorted(cheap, reverse=True)[:4]:
        print(f"      {src} -> {dst}: {weak} link(s) against {strong}")
    base = []
    for m in g.nodes:
        ca, ce = g.in_degree(m, weight="w"), g.out_degree(m, weight="w")
        if ca + ce and ce / (ca + ce) <= 0.10 and g.in_degree(m) >= 0.5 * (n - 1):
            base.append((m, g.in_degree(m), g.out_degree(m), ce))
    print("  shared foundations that use feature modules:", [(m, f"used_by={a}", f"uses {b} modules / {c} links") for m, a, b, c in base] or "none")
    order = s5.greedy_fas(g); pos = {m: i for i, m in enumerate(order)}
    tot = sum(d["w"] for _, _, d in g.edges(data=True)); bw = sum(d["w"] for a, b, d in g.edges(data=True) if pos[a] > pos[b])
    print(f"  against-the-grain share: {100*bw/max(1,tot):.1f}% of {tot} cross-module links")


def main():
    mode, root = sys.argv[1], sys.argv[2]
    ls = subprocess.run(["git", "-C", root, "ls-files", "-z"], capture_output=True).stdout.decode().split("\0")
    print(f"=== {os.path.basename(root)} ({mode})")
    if mode == "php":
        targets = [p for p in ls if p.endswith(".php")]
        t0 = time.perf_counter()
        with Pool(os.cpu_count(), initializer=php_init) as pool:
            res = pool.map(php_work, [(root, p) for p in targets], chunksize=64)
        wall = time.perf_counter() - t0
        print(f"  read {len(res)} PHP files, {sum(r['lines'] for r in res)} lines in {wall:.1f}s | functions {sum(r['n_methods'] for r in res)} | "
              f"files not fully understood {sum(r['error'] for r in res)} | grammar patterns rejected: {res[0]['bad'] or 'none'}")
        cats, precise = php_resolve(res)
        tot = sum(cats.values())
        print("  name linking:", {k: f"{v} ({100*v/tot:.1f}%)" for k, v in cats.most_common()})
        print(f"  file-to-file links: {len(precise)}")
        prod = [r["path"] for r in res if r["path"].startswith("src/") and not re.search(r"/[Tt]ests?/|/Resources/app/", r["path"])]
        rule, mod = dir_module_rule(prod)
        ps = set(prod)
        print(f"  production files: {len(prod)} | module rule chosen automatically: {rule}")
        boundary_checks([(a, b) for a, b in precise if a in ps and b in ps], mod)
        defs = {r["path"]: set(r["decls"]) for r in res}
        names = {r["path"]: set(r["refs"]) | {q.rsplit("\\", 1)[-1] for q in r["qrefs"]} | set(r["alias"]) | {v.rsplit("\\", 1)[-1] for v in r["alias"].values()} for r in res}
        pre_prod = {(a, b) for a, b in precise if a in ps and b in ps}
    else:
        targets = [p for p in ls if p.endswith(".java")]
        with Pool(os.cpu_count(), initializer=pb.init) as pool:
            res = pool.map(pb.work, [(root, p) for p in targets], chunksize=64)
        precise = set(pb.resolve_java(res)["_edges"])
        prod = [p for p in targets if s5.split(p) and "/resources/" not in p]
        ps = set(prod)
        _, mod = s5.module_rule(prod)
        defs = {r["path"]: {d.split(".")[-1] for d in r["decls"]} for r in res}
        names = {r["path"]: set(r["uses"]) | set(r["annos"]) | set(r["objs"]) | {q.split(".")[-1] for q in r["scoped"]} |
                 {n.rsplit(".", 1)[-1] for n, st in r["imports"] if not n.endswith("*")} for r in res}
        pre_prod = {(a, b) for a, b in precise if a in ps and b in ps}
    defs = {p: v for p, v in defs.items() if p in ps}
    names = {p: v for p, v in names.items() if p in ps}
    uniq, near = neutral_edges(defs, names)
    print("  language-neutral linker vs the language-specific one (production code):")
    compare("unique-name rule", pre_prod, uniq, mod)
    compare("+ nearest-folder tie-break", pre_prod, near, mod)


if __name__ == "__main__":
    main()
