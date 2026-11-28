#!/usr/bin/env python3
"""Stage 3 probe: what does the Artemis dependency model look like at each level of detail?

Usage: python -I model_probe.py <repo_dir>
Reads files only. Reuses the Stage 2 probe (parse_bench.py) from this trusted scripts directory.
"""
import os
import subprocess
import sys
from collections import Counter, defaultdict
from multiprocessing import Pool

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # trusted scripts dir only
import networkx as nx  # noqa: E402
import parse_bench as pb  # noqa: E402

JROOT = "src/main/java/de/tum/cit/aet/artemis/"
TROOT = "src/main/webapp/app/"


def kind(p):
    if "/resources/templates/" in p:
        return "excluded"
    if p.startswith("src/test/") or p.endswith(".spec.ts") or "/test/" in p:
        return "test"
    if p.startswith(JROOT) or p.startswith(TROOT):
        return "prod"
    return "other"


def parts(p):
    """-> (area, module, layer, package)"""
    if p.startswith(JROOT):
        seg = p[len(JROOT):].split("/")
        if len(seg) == 1:
            return "server", "(root)", "", JROOT
        return "server", seg[0], (seg[1] if len(seg) > 2 else ""), os.path.dirname(p)
    if p.startswith(TROOT):
        seg = p[len(TROOT):].split("/")
        if len(seg) == 1:
            return "client", "(root)", "", TROOT
        return "client", seg[0], (seg[1] if len(seg) > 2 else ""), os.path.dirname(p)
    return "other", "other", "", os.path.dirname(p)


def scc_stats(g):
    comps = [c for c in nx.strongly_connected_components(g) if len(c) > 1]
    sizes = sorted((len(c) for c in comps), reverse=True)
    return {"nodes": g.number_of_nodes(), "edges": g.number_of_edges(), "cycle_groups": len(comps),
            "nodes_in_cycles": sum(sizes), "largest_cycle_group": sizes[0] if sizes else 0,
            "top_sizes": sizes[:5]}


def main():
    root = sys.argv[1]
    ls = subprocess.run(["git", "-C", root, "ls-files", "-z"], capture_output=True).stdout.decode().split("\0")
    all_paths = set(ls)
    targets = [p for p in ls if p.endswith((".java", ".ts", ".tsx")) and not p.endswith(".d.ts")]
    with Pool(os.cpu_count(), initializer=pb.init) as pool:
        res = pool.map(pb.work, [(root, p) for p in targets], chunksize=64)
    java = [r for r in res if r["lang"] == "java"]
    ts = [r for r in res if r["lang"] != "java"]
    edges = pb.resolve_java(java)["_edges"] + pb.resolve_ts(ts, root, all_paths)["_edges"]

    kinds = Counter(kind(p) for p in targets)
    print("files by kind:", dict(kinds))
    print("edges all:", len(edges))
    by_pair = Counter((kind(a), kind(b)) for a, b in edges)
    print("edges by (from,to) kind:", {f"{a}->{b}": n for (a, b), n in by_pair.most_common(8)})

    prod_files = [p for p in targets if kind(p) == "prod"]
    pe = [(a, b) for a, b in edges if kind(a) == "prod" and kind(b) == "prod"]
    n_funcs = sum(len(r["methods"]) for r in java if kind(r["path"]) == "prod") + \
        sum(r["n_fn"] for r in ts if kind(r["path"]) == "prod")
    n_types = sum(len(r["decls"]) for r in java if kind(r["path"]) == "prod") + \
        sum(r["n_decl"] for r in ts if kind(r["path"]) == "prod")
    print("\nPROD ONLY -- levels of detail")
    print(" functions/methods:", n_funcs, "| classes/types:", n_types, "| files:", len(prod_files))

    for area in ("server", "client"):
        fs = [p for p in prod_files if parts(p)[0] == area]
        es = [(a, b) for a, b in pe if parts(a)[0] == area and parts(b)[0] == area]
        gf = nx.DiGraph(); gf.add_nodes_from(fs); gf.add_edges_from(es)
        gp = nx.DiGraph(); gp.add_nodes_from({parts(p)[3] for p in fs})
        gl = nx.DiGraph(); gl.add_nodes_from({parts(p)[1] + "/" + parts(p)[2] for p in fs})
        gm = nx.DiGraph(); gm.add_nodes_from({parts(p)[1] for p in fs})
        w = Counter()
        cross = 0
        for a, b in es:
            pa, pb_ = parts(a), parts(b)
            if pa[3] != pb_[3]:
                gp.add_edge(pa[3], pb_[3])
            if (pa[1], pa[2]) != (pb_[1], pb_[2]):
                gl.add_edge(pa[1] + "/" + pa[2], pb_[1] + "/" + pb_[2])
            if pa[1] != pb_[1]:
                gm.add_edge(pa[1], pb_[1]); w[(pa[1], pb_[1])] += 1; cross += 1
        print(f"\n[{area}] file links: {len(es)}  crossing a module boundary: {cross} ({100*cross/max(1,len(es)):.1f}%)")
        print("  file level   :", scc_stats(gf))
        print("  package level:", scc_stats(gp))
        print("  module/layer :", scc_stats(gl))
        print("  module level :", scc_stats(gm))
        n = gm.number_of_nodes()
        mutual = sum(1 for a, b in gm.edges if a < b and gm.has_edge(b, a))
        print(f"  module pairs connected: {gm.number_of_edges()} of {n*(n-1)} possible directed; mutual (both ways) pairs: {mutual}")
        indeg = sorted(((gm.in_degree(m), gm.out_degree(m), m) for m in gm.nodes), reverse=True)[:8]
        print("  most depended-on modules (in, out, name):", indeg)
        fin = Counter(b for a, b in es)
        print("  most depended-on files:", [(os.path.basename(p), c) for p, c in fin.most_common(6)])
        print("  heaviest module->module:", [(f"{a}->{b}", c) for (a, b), c in w.most_common(6)])
        if area == "server":
            # layer direction inside the server: which layer uses which
            lw = Counter()
            for a, b in es:
                la, lb = parts(a)[2] or "(root)", parts(b)[2] or "(root)"
                lw[(la, lb)] += 1
            layers = ["web", "service", "repository", "domain", "dto", "api", "config", "util", "exception"]
            print("  layer->layer link counts (rows use columns):")
            print("   " + "".join(f"{c[:6]:>8}" for c in layers))
            for r in layers:
                print(f"   {r[:6]:<6}" + "".join(f"{lw.get((r, c), 0):>8}" for c in layers))
            # Artemis's own rule: other modules should be reached through their api package
            tgt = Counter()
            for a, b in es:
                pa, pb_ = parts(a), parts(b)
                if pa[1] != pb_[1]:
                    tgt[pb_[2] or "(root)"] += 1
            print("  cross-module links by TARGET layer:", tgt.most_common(10))


if __name__ == "__main__":
    main()
