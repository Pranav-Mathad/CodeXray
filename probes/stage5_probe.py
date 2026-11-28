#!/usr/bin/env python3
"""Stage 5 generality probe: do the teammate's boundary finding types work on any Java repo
with NO project-specific settings?  Usage: python -I stage5_probe.py <repo_dir>
Reads files only. Reuses parse_bench.py from this trusted scripts directory.
"""
import os
import subprocess
import sys
from collections import Counter, defaultdict
from multiprocessing import Pool

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # trusted scripts dir only
import networkx as nx  # noqa: E402
import parse_bench as pb  # noqa: E402

MARK = "src/main/java/"


def split(p):
    i = p.find(MARK)
    if i < 0:
        return None
    return (p[:i].rstrip("/") or "(root)"), p[i + len(MARK):].split("/")[:-1]


def module_rule(files):
    """Generic rule: build units if there are enough of them, else package depth that yields >= 8 groups."""
    by_build = defaultdict(list)
    for p in files:
        b, segs = split(p)
        by_build[b].append(segs)
    big = [b for b, v in by_build.items() if len(v) >= 20]
    if len(big) >= 8:
        return "build units", {p: split(p)[0] for p in files}
    rule = {}
    depth_used = {}
    for b, seglists in by_build.items():
        if len(seglists) < 200:
            depth_used[b] = None
            continue
        # dominant prefix: keep descending while one folder holds >= 90% of the files (ignores stray packages)
        common = []
        while True:
            c = Counter(s[len(common)] for s in seglists if len(s) > len(common) and s[:len(common)] == common)
            if not c or c.most_common(1)[0][1] < 0.9 * len(seglists):
                break
            common.append(c.most_common(1)[0][0])
        k0 = len(common)
        inside = [s for s in seglists if s[:k0] == common]
        for k in range(1, 6):
            groups = {tuple(s[k0:k0 + k]) for s in inside}
            if len(groups) >= 8:
                break
        depth_used[b] = (k0, k, tuple(common))
    out = {}
    for p in files:
        b, segs = split(p)
        d = depth_used[b]
        if d is None:
            out[p] = b
        else:
            k0, k, common = d
            name = ("/".join(segs[k0:k0 + k]) or "(root)") if tuple(segs[:k0]) == common else "(stray packages)"
            out[p] = (b + ":" if len(by_build) > 1 else "") + name
    return "package depth " + str({b: (d[0], d[1]) for b, d in depth_used.items() if d}), out


def greedy_fas(g):
    """Eades-Lin-Smyth ordering; returns order. Edge weight attr 'w'."""
    h = g.copy()
    s1, s2 = [], []
    while h.number_of_nodes():
        changed = True
        while changed:
            changed = False
            for n in sorted(h.nodes):
                if h.out_degree(n) == 0:
                    s2.insert(0, n); h.remove_node(n); changed = True
            for n in sorted(h.nodes):
                if h.in_degree(n) == 0:
                    s1.append(n); h.remove_node(n); changed = True
        if h.number_of_nodes():
            best = max(sorted(h.nodes), key=lambda n: h.out_degree(n, weight="w") - h.in_degree(n, weight="w"))
            s1.append(best); h.remove_node(best)
    return s1 + s2


def main():
    root = sys.argv[1]
    ls = subprocess.run(["git", "-C", root, "ls-files", "-z"], capture_output=True).stdout.decode().split("\0")
    targets = [p for p in ls if p.endswith(".java")]
    with Pool(os.cpu_count(), initializer=pb.init) as pool:
        res = pool.map(pb.work, [(root, p) for p in targets], chunksize=64)
    edges = pb.resolve_java(res)["_edges"]
    prod = [p for p in targets if split(p) and "/resources/" not in p]
    prodset = set(prod)
    rule_name, mod = module_rule(prod)
    es = [(a, b) for a, b in edges if a in prodset and b in prodset]
    print(f"repo: {os.path.basename(root)} | prod java files: {len(prod)} | file links: {len(es)}")
    print("module rule chosen automatically:", rule_name)

    w = Counter()
    for a, b in es:
        if mod[a] != mod[b]:
            w[(mod[a], mod[b])] += 1
    g = nx.DiGraph()
    g.add_nodes_from(set(mod.values()))
    for (a, b), n in w.items():
        g.add_edge(a, b, w=n)
    sizes = Counter(mod.values())
    comps = sorted((len(c) for c in nx.strongly_connected_components(g) if len(c) > 1), reverse=True)
    print(f"modules: {g.number_of_nodes()} | module links: {g.number_of_edges()} | cross-module file links: {sum(w.values())}")
    print("module cycle groups (sizes):", comps[:6])

    pairs = [(a, b) for a, b in g.edges if a < b and g.has_edge(b, a)]
    cheap = []
    for a, b in pairs:
        x, y = g[a][b]["w"], g[b][a]["w"]
        weak, strong = (x, y) if x <= y else (y, x)
        src, dst = (a, b) if x <= y else (b, a)
        if weak <= 3 and strong / weak >= 10:
            cheap.append((strong, weak, src, dst))
    print(f"two-way module pairs: {len(pairs)} | cheap cycle breakers (weak<=3, strong/weak>=10): {len(cheap)}")
    for strong, weak, src, dst in sorted(cheap, reverse=True)[:5]:
        print(f"    {src} -> {dst}: {weak} link(s) against {strong}")

    n = g.number_of_nodes()
    base = []
    for m in g.nodes:
        ca, ce = g.in_degree(m, weight="w"), g.out_degree(m, weight="w")
        inst = ce / (ca + ce) if ca + ce else 0
        if inst <= 0.10 and g.in_degree(m) >= 0.5 * (n - 1):
            base.append((m, round(inst, 3), g.in_degree(m), g.out_degree(m), ce))
    print("base modules by the teammate's gate (I<=0.10, used by >=50% of modules):",
          [(m, f"I={i}", f"used_by={a}", f"uses={b} modules/{c} links") for m, i, a, b, c in base] or "NONE")
    top = sorted(((g.in_degree(m), round(g.out_degree(m, weight='w') / max(1, g.in_degree(m, weight='w') + g.out_degree(m, weight='w')), 2), m)
                  for m in g.nodes), reverse=True)[:5]
    print("  most-used modules (used_by, instability, name):", top)

    order = greedy_fas(g)
    pos = {m: i for i, m in enumerate(order)}
    back = [(a, b, d["w"]) for a, b, d in g.edges(data=True) if pos[a] > pos[b]]
    tot = sum(d["w"] for _, _, d in g.edges(data=True))
    bw = sum(x[2] for x in back)
    print(f"against-the-grain share: {bw} of {tot} cross-module links = {100*bw/max(1,tot):.1f}% "
          f"({len(back)} of {g.number_of_edges()} module links)")

    # layer habit: do second-level folder names repeat across modules?
    layer_of = {}
    lay_count = defaultdict(set)
    for p in prod:
        b, segs = split(p)
        m = mod[p]
        mseg = m.split(":")[-1].split("/")
        # layer = first package segment below the module's own segments
        try:
            idx = next(i for i in range(len(segs)) if segs[i:i + len(mseg)] == mseg) + len(mseg)
            lay = segs[idx] if idx < len(segs) else ""
        except StopIteration:
            lay = ""
        layer_of[p] = lay
        if lay:
            lay_count[lay].add(m)
    common_layers = sorted(((len(v), k) for k, v in lay_count.items() if len(v) >= 0.3 * n), reverse=True)
    print("folder names shared by >=30% of modules (candidate layers):", [(k, c) for c, k in common_layers][:12] or "NONE")
    if len(common_layers) >= 3:
        names = [k for _, k in common_layers][:8]
        lw = Counter((layer_of[a], layer_of[b]) for a, b in es if layer_of[a] in names and layer_of[b] in names and layer_of[a] != layer_of[b])
        lop = []
        for i, x in enumerate(names):
            for y in names[i + 1:]:
                f, r = lw.get((x, y), 0), lw.get((y, x), 0)
                if f + r >= 50 and min(f, r) / (f + r) <= 0.05:
                    lop.append((max(f, r), min(f, r), (x, y) if f >= r else (y, x)))
        print("  layer pairs with a clear majority direction (>=95% one way):")
        for big, small, (x, y) in sorted(lop, reverse=True)[:8]:
            print(f"    {x} -> {y}: {big} links; reverse: {small}")
        if ("service", "web") in lw:
            tg = Counter(os.path.basename(b) for a, b in es if layer_of[a] == "service" and layer_of[b] == "web")
            print("  what the service->web exceptions point at:", tg.most_common(8))


if __name__ == "__main__":
    main()
