#!/usr/bin/env python3
"""Recheck of two spec numbers, using the pipeline's own linking rules (spec section 6.3).

  roles <repo>        web-facing vs service links on a Java repo, under the folder definition:
                      a file is web-facing if the folder directly under its module is named `web`,
                      service code if that folder is named `service`. Compares the pipeline linker
                      (imports by path ending + same-folder names) with the usage-only comparison
                      linker and explains every link the two disagree on.
  grain <repo> <java|php>
                      against-the-grain share at module level, from the pipeline linker.

Reads files only. Usage: python -I recheck_probe.py roles|grain <repo_dir> [java|php]
"""
import os
import re
import subprocess
import sys
from collections import Counter
from multiprocessing import Pool

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # trusted scripts dir only
import networkx as nx  # noqa: E402
import neutral_probe as npb  # noqa: E402
import parse_bench as pb  # noqa: E402
import stage5_probe as s5  # noqa: E402
import universal_probe as up  # noqa: E402


def ls_files(root):
    return [p for p in subprocess.run(["git", "-C", root, "ls-files", "-z"], capture_output=True).stdout.decode().split("\0") if p]


def pipeline_links(root, targets):
    with Pool(os.cpu_count(), initializer=npb.init) as pool:
        res = pool.map(npb.work, [(root, p) for p in targets], chunksize=32)
    e_imp, e_dir, _e_uniq, _stats = npb.link(res, targets)
    return e_imp, e_dir


def folder_role(path, mod):
    """Folder directly under the file's module (spec section 7.3)."""
    b, segs = s5.split(path)
    mseg = mod[path].split(":")[-1].split("/")
    for i in range(len(segs)):
        if segs[i:i + len(mseg)] == mseg:
            j = i + len(mseg)
            return segs[j] if j < len(segs) else ""
    return ""


def roles(root):
    ls = ls_files(root)
    targets = [p for p in ls if p.endswith(".java")]
    prod = [p for p in targets if s5.split(p) and "/resources/" not in p]
    ps = set(prod)
    _, mod = s5.module_rule(prod)
    role = {p: folder_role(p, mod) for p in prod}
    e_imp, e_dir = pipeline_links(root, targets)
    pipe = {(a, b) for a, b in (e_imp | e_dir) if a in ps and b in ps}
    with Pool(os.cpu_count(), initializer=pb.init) as pool:
        pres = pool.map(pb.work, [(root, p) for p in targets], chunksize=64)
    usage = {(a, b) for a, b in pb.resolve_java(pres)["_edges"] if a in ps and b in ps}
    byp = {r["path"]: r for r in pres}

    def count(es, x, y):
        return sorted((a, b) for a, b in es if role[a] == x and role[b] == y)

    print(f"repo {os.path.basename(root)} | production Java files {len(prod)} | web-facing files {sum(1 for p in prod if role[p]=='web')} | service files {sum(1 for p in prod if role[p]=='service')}")
    for name, es in (("pipeline linker (spec 6.3)", pipe), ("usage-only comparison linker", usage)):
        ws, sw = count(es, "web", "service"), count(es, "service", "web")
        print(f"  {name:<30} web->service {len(ws):>5} | service->web {len(sw):>3} | conformance {100*len(ws)/max(1,len(ws)+len(sw)):.2f}%")
    p_sw, u_sw = set(count(pipe, "service", "web")), set(count(usage, "service", "web"))
    p_ws, u_ws = set(count(pipe, "web", "service")), set(count(usage, "web", "service"))
    print(f"  service->web: in both {len(p_sw & u_sw)} | pipeline only {len(p_sw - u_sw)} | usage-only linker only {len(u_sw - p_sw)}")
    print(f"  web->service: in both {len(p_ws & u_ws)} | pipeline only {len(p_ws - u_ws)} | usage-only linker only {len(u_ws - p_ws)}")
    print(f"  service->web links by rule: import {len([e for e in p_sw if e in e_imp])}, same-folder name {len([e for e in p_sw if e in e_dir and e not in e_imp])}")

    def explain(a, b):
        r = byp[a]
        src = open(os.path.join(root, a), encoding="utf-8", errors="replace").read()
        cls = os.path.basename(b)[:-5]
        imps = [(n, st) for n, st in r["imports"] if n.split(".")[-1] == cls or (st and n.rsplit(".", 1)[0].split(".")[-1] == cls) or f".{cls}." in n + "."]
        used_in_code = cls in r["uses"] or cls in r["annos"] or cls in r["objs"] or any(q.split(".")[0] == cls or q.split(".")[-1] == cls for q in r["scoped"])
        body = re.sub(r"^\s*import\s[^\n]*\n", "", src, flags=re.M)
        nocomment = re.sub(r"/\*.*?\*/|//[^\n]*", " ", body, flags=re.S)
        in_code_text = re.search(r"\b" + re.escape(cls) + r"\b", nocomment) is not None
        in_comment = re.search(r"\b" + re.escape(cls) + r"\b", body) is not None and not in_code_text
        static = [n for n, st in imps if st]
        if static and not used_in_code:
            member = static[0].rsplit(".", 1)[-1]
            return "static import of a member; the class name itself never appears in code" + ("" if re.search(r"\b" + re.escape(member) + r"\b", nocomment) or member == "*" else " (member unused)")
        if imps and in_comment:
            return "imported, name used only in comments"
        if imps and not in_code_text:
            return "imported, name not used at all"
        if imps and in_code_text and not used_in_code:
            return "imported and used in code in a form the usage-only linker does not read"
        if not imps:
            return "no import of this class found (possible wrong match)"
        return "other"

    why = Counter()
    ex = {}
    for a, b in sorted(p_sw - u_sw):
        w = explain(a, b); why[w] += 1; ex.setdefault(w, []).append((os.path.basename(a), os.path.basename(b)))
    print("  why the pipeline has service->web links the usage-only linker lacks:")
    for w, n in why.most_common():
        print(f"    {n:>3}  {w}   e.g. {ex[w][:2]}")
    why2 = Counter(explain(a, b) for a, b in sorted(p_ws - u_ws))
    print("  same for web->service:", dict(why2))
    if u_sw - p_sw:
        print("  usage-only linker only (service->web):", [(os.path.basename(a), os.path.basename(b)) for a, b in sorted(u_sw - p_sw)][:6])
    if u_ws - p_ws:
        print("  usage-only linker only (web->service), count and sample:", len(u_ws - p_ws), [(os.path.basename(a), os.path.basename(b)) for a, b in sorted(u_ws - p_ws)][:4])
    tg = Counter(os.path.basename(b) for a, b in p_sw)
    print("  service->web targets (pipeline):", tg.most_common(6))
    comment_only = sum(1 for a, b in p_sw if explain(a, b) in ("imported, name used only in comments", "imported, name not used at all"))
    print(f"  of the {len(p_sw)} service->web links, imports whose name is used only in comments or not at all: {comment_only}")


def grain(root, lang):
    ls = ls_files(root)
    if lang == "java":
        targets = [p for p in ls if p.endswith(".java")]
        prod = [p for p in targets if s5.split(p) and "/resources/" not in p]
        rule, mod = s5.module_rule(prod)
    else:
        targets = [p for p in ls if p.endswith(".php")]
        prod = [p for p in targets if p.startswith("src/") and not re.search(r"/[Tt]ests?/|/Resources/app/", p)]
        rule, mod = up.dir_module_rule(prod)
    ps = set(prod)
    e_imp, e_dir = pipeline_links(root, targets)
    es = {(a, b) for a, b in (e_imp | e_dir) if a in ps and b in ps}
    w = Counter((mod[a], mod[b]) for a, b in es if mod[a] != mod[b])
    g = nx.DiGraph(); g.add_nodes_from(set(mod.values()))
    for (a, b), n in w.items():
        g.add_edge(a, b, w=n)
    order = s5.greedy_fas(g)
    pos = {m: i for i, m in enumerate(order)}
    tot = sum(w.values())
    back = sum(n for (a, b), n in w.items() if pos[a] > pos[b])
    nback = sum(1 for (a, b) in w if pos[a] > pos[b])
    pairs = sum(1 for a, b in g.edges if a < b and g.has_edge(b, a))
    print(f"repo {os.path.basename(root)} [{lang}] | module rule: {rule} | modules {g.number_of_nodes()} | file links {len(es)} | cross-module links {tot}")
    print(f"  against-the-grain share: {back} of {tot} = {100*back/max(1,tot):.1f}%  ({nback} of {g.number_of_edges()} module-to-module links; two-way module pairs {pairs})")
    print(f"  order, users first: {order[:4]} ... foundations last: {order[-4:]}")
    order2 = s5.greedy_fas(g)
    print("  same order on a second run:", order == order2)


if __name__ == "__main__":
    if sys.argv[1] == "roles":
        roles(sys.argv[2])
    else:
        grain(sys.argv[2], sys.argv[3])
