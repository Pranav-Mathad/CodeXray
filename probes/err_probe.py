import os, sys, subprocess
import tree_sitter_java as tsj, tree_sitter_typescript as tsts
from tree_sitter import Language, Parser
root = sys.argv[1]
P = {"java": Parser(Language(tsj.language())), "ts": Parser(Language(tsts.language_typescript())), "tsx": Parser(Language(tsts.language_tsx()))}
ls = subprocess.run(["git", "-C", root, "ls-files", "-z"], capture_output=True).stdout.decode().split("\0")
tot = {"java": [0, 0, 0], "ts": [0, 0, 0]}
shown = 0
for p in ls:
    if not p.endswith((".java", ".ts", ".tsx")) or p.endswith(".d.ts"): continue
    ext = p.rsplit(".", 1)[-1]; src = open(os.path.join(root, p), "rb").read()
    t = P[ext].parse(src)
    if not t.root_node.has_error: continue
    k = "java" if ext == "java" else "ts"
    tmpl = "/resources/templates/" in p
    tot[k][0 if tmpl else 1] += 1
    if tmpl: continue
    # find first ERROR / missing node
    stack = [t.root_node]; bad = None
    while stack:
        n = stack.pop()
        if n.type == "ERROR" or n.is_missing: bad = n; break
        stack.extend(c for c in reversed(n.children) if c.has_error or c.is_missing)
    if bad is not None:
        tot[k][2] += bad.end_point[0] - bad.start_point[0] + 1
        if shown < 12:
            shown += 1
            line = src.split(b"\n")[bad.start_point[0]].decode("utf-8", "replace").strip()[:150]
            print(f"{p.split('/')[-1]}:{bad.start_point[0]+1} [{bad.type}{' missing' if bad.is_missing else ''}] {line}")
print("error files  [in templates, real code, lines in first error region]:", tot)
