// Which modules and links belong to one finding's close-up (spec.md §10.2 screen 3).
// web/scripts/layout.mjs mirrors `closeUpModules` in plain JavaScript; keep them in step.
import type { Edge, Finding, Node } from "../../contracts/generated";
import { moduleEdges, moduleOf } from "../grid/cells";

export const MAX_MODULES = 8;

/**
 * The modules of the finding's targets, then their strongest neighbours by total link
 * count in either direction, up to `max`. Ties are broken by node id, so the choice is
 * the same on every run.
 */
export function closeUpModules(
  finding: Finding,
  nodes: Node[],
  edges: Edge[],
  order: string[],
  max = MAX_MODULES,
): string[] {
  const chosen: string[] = [];
  for (const target of finding.targets) {
    const module = moduleOf(nodes, target.node_id);
    if (module && !chosen.includes(module)) chosen.push(module);
  }
  if (chosen.length === 0) return [];

  const weight = new Map<string, number>();
  for (const edge of moduleEdges(order, edges)) {
    const inSrc = chosen.includes(edge.src);
    const inDst = chosen.includes(edge.dst);
    if (inSrc && !inDst) weight.set(edge.dst, (weight.get(edge.dst) ?? 0) + edge.count);
    if (inDst && !inSrc) weight.set(edge.src, (weight.get(edge.src) ?? 0) + edge.count);
  }
  const neighbours = [...weight.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id]) => id);
  return [...chosen, ...neighbours].slice(0, Math.max(max, chosen.length));
}

/** Module-to-module edges with both ends in the given set. */
export function closeUpEdges(modules: string[], order: string[], edges: Edge[]): Edge[] {
  const set = new Set(modules);
  return moduleEdges(order, edges).filter((e) => set.has(e.src) && set.has(e.dst));
}
