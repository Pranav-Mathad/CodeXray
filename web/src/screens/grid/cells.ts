// Pure helpers for the structure grid. A cell is one module using another: row = source,
// column = target, both in the users-to-foundations order of spec.md §9.5.
import type { Edge, Finding, Node } from "../../contracts/generated";

export const cellKey = (src: string, dst: string): string => `${src}~${dst}`;

export function splitCellKey(key: string): [string, string] | null {
  const at = key.indexOf("~");
  return at > 0 ? [key.slice(0, at), key.slice(at + 1)] : null;
}

/**
 * True when the link points from a foundation back up to one of its users: the source
 * sits below the target in the order. A module missing from the order never counts.
 */
export function againstGrain(order: string[], src: string, dst: string): boolean {
  const from = order.indexOf(src);
  const to = order.indexOf(dst);
  return from >= 0 && to >= 0 && from > to;
}

/**
 * The module a node belongs to, walking `parent_id` up. A class or function id that has
 * no node of its own ("F:path#Name") falls back to its file.
 */
export function moduleOf(nodes: Node[], nodeId: string): string | null {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  let node = byId.get(nodeId);
  if (!node && nodeId.includes("#")) node = byId.get(nodeId.slice(0, nodeId.indexOf("#")));
  const seen = new Set<string>();
  while (node && !seen.has(node.id)) {
    if (node.level === "module") return node.id;
    seen.add(node.id);
    node = node.parent_id ? byId.get(node.parent_id) : undefined;
  }
  return null;
}

/** Every existing edge whose two ends are both modules of the finding's targets. */
export function findingCells(finding: Finding, nodes: Node[], edges: Edge[]): Set<string> {
  const modules = new Set<string>();
  for (const target of finding.targets) {
    const module = moduleOf(nodes, target.node_id);
    if (module) modules.add(module);
  }
  const keys = new Set<string>();
  for (const edge of edges) {
    if (edge.src !== edge.dst && modules.has(edge.src) && modules.has(edge.dst)) {
      keys.add(cellKey(edge.src, edge.dst));
    }
  }
  return keys;
}

/** The modules a finding touches, for highlighting axis labels. */
export function findingModules(finding: Finding, nodes: Node[]): Set<string> {
  const modules = new Set<string>();
  for (const target of finding.targets) {
    const module = moduleOf(nodes, target.node_id);
    if (module) modules.add(module);
  }
  return modules;
}

/** Module-to-module edges only: both ends in the order, never a module with itself. */
export function moduleEdges(order: string[], edges: Edge[]): Edge[] {
  const inOrder = new Set(order);
  return edges.filter(
    (edge) => edge.src !== edge.dst && inOrder.has(edge.src) && inOrder.has(edge.dst),
  );
}
