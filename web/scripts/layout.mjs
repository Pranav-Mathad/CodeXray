#!/usr/bin/env node
// Computes the close-up positions for every finding of one bundle, so the picture is the
// same on every run (spec.md §10.4).
//
//   node web/scripts/layout.mjs <bundle folder>
//
// Reads index.json, findings.json and map.json in the folder and writes layouts.json.
// The module choice mirrors closeUpModules in web/src/screens/closeup/select.ts.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import ELK from "elkjs/lib/elk.bundled.js";

const MAX_MODULES = 8;

const folder = process.argv[2];
if (!folder) {
  console.error("usage: node web/scripts/layout.mjs <bundle folder>");
  process.exit(2);
}

const readJson = async (name) => JSON.parse(await readFile(join(folder, name), "utf8"));

const index = await readJson("index.json");
const findings = (await readJson(index.files?.findings ?? "findings.json")).findings;
const map = await readJson(index.files?.map ?? "map.json");

const byId = new Map(map.nodes.map((node) => [node.id, node]));
const inOrder = new Set(map.module_order);
const edges = map.edges.filter((e) => e.src !== e.dst && inOrder.has(e.src) && inOrder.has(e.dst));

function moduleOf(nodeId) {
  let node = byId.get(nodeId);
  if (!node && nodeId.includes("#")) node = byId.get(nodeId.slice(0, nodeId.indexOf("#")));
  const seen = new Set();
  while (node && !seen.has(node.id)) {
    if (node.level === "module") return node.id;
    seen.add(node.id);
    node = node.parent_id ? byId.get(node.parent_id) : undefined;
  }
  return null;
}

function closeUpModules(finding) {
  const chosen = [];
  for (const target of finding.targets) {
    const module = moduleOf(target.node_id);
    if (module && !chosen.includes(module)) chosen.push(module);
  }
  if (chosen.length === 0) return [];
  const weight = new Map();
  for (const edge of edges) {
    const inSrc = chosen.includes(edge.src);
    const inDst = chosen.includes(edge.dst);
    if (inSrc && !inDst) weight.set(edge.dst, (weight.get(edge.dst) ?? 0) + edge.count);
    if (inDst && !inSrc) weight.set(edge.src, (weight.get(edge.src) ?? 0) + edge.count);
  }
  const neighbours = [...weight.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id]) => id);
  return [...chosen, ...neighbours].slice(0, Math.max(MAX_MODULES, chosen.length));
}

const label = (id) => byId.get(id)?.path ?? id.replace(/^M:/, "");
const elk = new ELK();

async function layoutFor(finding) {
  const modules = closeUpModules(finding).sort();
  const set = new Set(modules);
  const links = edges
    .filter((e) => set.has(e.src) && set.has(e.dst))
    .sort((a, b) => a.id.localeCompare(b.id));
  const graph = await elk.layout({
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      "elk.layered.spacing.nodeNodeBetweenLayers": "120",
      "elk.spacing.nodeNode": "48",
      "elk.randomSeed": "1",
    },
    children: modules.map((id) => ({
      id,
      width: Math.max(96, label(id).length * 9 + 40),
      height: 48,
    })),
    edges: links.map((e) => ({ id: e.id, sources: [e.src], targets: [e.dst] })),
  });
  const positions = (graph.children ?? [])
    .map((child) => ({
      node_id: child.id,
      // Cytoscape's preset layout places node centres.
      x: Math.round(child.x + child.width / 2),
      y: Math.round(child.y + child.height / 2),
    }))
    .sort((a, b) => a.node_id.localeCompare(b.node_id));
  return { finding_id: finding.id, positions };
}

// Keys sorted at every level, 2-space indent, one trailing newline: the same input gives
// the same bytes.
function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortKeys(value[key])]),
    );
  }
  return value;
}

const layouts = [];
for (const finding of [...findings].sort((a, b) => a.id.localeCompare(b.id))) {
  layouts.push(await layoutFor(finding));
}
const out = sortKeys({ schema: "codexray.layouts/1", layouts });
const file = join(folder, index.files?.layouts ?? "layouts.json");
await writeFile(file, `${JSON.stringify(out, null, 2)}\n`);
console.log(`wrote ${layouts.length} layouts to ${file}`);
