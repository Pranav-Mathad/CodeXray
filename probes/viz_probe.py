#!/usr/bin/env python3
"""Stage 4 / 7 probe: is a module map readable, and does 'transitive dependents' tell findings apart?
Usage: python -I viz_probe.py <repo_dir> <java|php>
Reads files only; reuses the earlier probes in this trusted scripts directory.
"""
import os
import re
import statistics
import subprocess
import sys
from collections import Counter
from multiprocessing import Pool

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # trusted scripts dir only
import networkx as nx  # noqa: E402
import parse_bench as pb  # noqa: E402
import stage5_probe as s5  # noqa: E402
import universal_probe as up  # noqa: E402


def load(root, lang):
    ls = [p for p in subprocess.run(["git", "-C", root, "ls-files", "-z"], capture_output=True).stdout.decode().split("\0") if p]
    if lang == "java":
        t = [p for p in ls if p.endswith(".java")]
        with Pool(os.cpu_count(), initializer=pb.init) as pool:
            res = pool.map(pb.work, [(root, p) for p in t], chunksize=64)
        edges = pb.resolve_java(res)["_edges"]
        prod = [p for p in t if s5.split(p) and "/resources/" not in p]
        _, mod = s5.module_rule(prod)
    else:
        t = [p for p in ls if p.endswith(".php")]
        with Pool(os.cpu_count(), initializer=up.php_init) as pool:
            res = pool.map(up.php_work, [(root, p) for p in t], chunksize=64)
        _, edges = up.php_resolve(res)
        prod = [p for p in t if p.startswith("src/") and not re.search(r"/[Tt]ests?/|/Resources/app/", p)]
        _, mod = up.dir_module_rule(prod)
    ps = set(prod)
    return prod, [(a, b) for a, b in edges if a in ps and b in ps], mod


def main():
    root, lang = sys.argv[1], sys.argv[2]
    prod, es, mod = load(root, lang)
    print(f"=== {os.path.basename(root)} [{lang}] production files {len(prod)}, file links {len(es)}")

    # ---- 1. how crowded is the module map?
    w = Counter((mod[a], mod[b]) for a, b in es if mod[a] != mod[b])
    g = nx.DiGraph(); g.add_nodes_from(set(mod.values()))
    for (a, b), n in w.items():
        g.add_edge(a, b, w=n)
    n, m = g.number_of_nodes(), g.number_of_edges()
    tot = sum(w.values())
    acc, k80 = 0, 0
    for _, c in w.most_common():
        acc += c; k80 += 1
        if acc >= 0.8 * tot:
            break
    order = s5.greedy_fas(g); pos = {x: i for i, x in enumerate(order)}
    back = [(a, b, d["w"]) for a, b, d in g.edges(data=True) if pos[a] > pos[b]]
    print(f"  module map: {n} boxes, {m} arrows (average {m/max(1,n):.1f} arrows per box; {100*m/max(1,n*(n-1)):.0f}% of all possible arrows exist)")
    print(f"  arrows needed to carry 80% of all links: {k80} | arrows against the main direction: {len(back)} (of these with >=5 links: {sum(1 for x in back if x[2] >= 5)}, with <=3 links: {sum(1 for x in back if x[2] <= 3)})")
    deg = sorted((g.in_degree(x) + g.out_degree(x) for x in g.nodes), reverse=True)
    print(f"  arrows touching one box: median {statistics.median(deg)}, busiest {deg[0]}")

    # ---- 2. does 'transitive dependents' (ripple) tell things apart?
    fg = nx.DiGraph(); fg.add_nodes_from(prod); fg.add_edges_from(es)
    cond = nx.condensation(fg)                      # DAG of loop-groups
    size = {c: len(cond.nodes[c]["members"]) for c in cond.nodes}
    idx = {c: i for i, c in enumerate(cond.nodes)}
    reach = {}
    for c in nx.topological_sort(cond):             # who can reach c  (c's transitive dependents)
        bits = 1 << idx[c]
        for p in cond.predecessors(c):
            bits |= reach[p]
        reach[c] = bits
    cid = cond.graph["mapping"]
    inv = {i: c for c, i in idx.items()}

    def dependents(c):
        b, s, i = reach[c], 0, 0
        while b:
            if b & 1:
                s += size[inv[i]]
            b >>= 1; i += 1
        return s - 1

    dep_by_comp = {c: dependents(c) for c in cond.nodes}
    trans = {f: dep_by_comp[cid[f]] for f in prod}
    direct = {f: fg.in_degree(f) for f in prod}
    N = len(prod)
    vals = sorted(trans.values())
    used = [f for f in prod if direct[f] > 0]
    big = sum(1 for f in used if trans[f] >= 0.25 * N)
    print(f"  files that something depends on: {len(used)} | of these, reachable from >=25% of the codebase: {big} ({100*big/max(1,len(used)):.0f}%)")
    top = sorted(used, key=lambda f: -direct[f])[:200]
    tv = Counter(trans[f] // 50 * 50 for f in top)
    print(f"  among the 200 most-used files: distinct 'ripple' values (rounded to 50) = {len(tv)}; most common value covers {tv.most_common(1)[0][1]} of 200 files")
    print(f"  the same 200 files by DIRECT users: from {direct[top[0]]} down to {direct[top[-1]]} (all different enough to rank)")
    ex = sorted(used, key=lambda f: -direct[f])[:4] + sorted(used, key=lambda f: -direct[f])[100:102]
    print("  examples (file: direct users / ripple):", [(os.path.basename(f), direct[f], trans[f]) for f in ex])
    two = {}
    rev = fg.reverse(copy=False)
    for f in ex:
        seen = set(rev[f]); nxt = set()
        for x in seen:
            nxt.update(rev[x])
        two[os.path.basename(f)] = len((seen | nxt) - {f})
    print("  within two steps:", two)


if __name__ == "__main__":
    main()
