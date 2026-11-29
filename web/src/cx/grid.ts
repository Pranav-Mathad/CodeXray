// Pure helpers for the structure grid. A cell is one module using another: row = source,
// column = target, both in the users-to-foundations order of spec.md §9.5.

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

interface TreeNode {
  id: string;
  level: string;
  parent_id: string | null;
}

/**
 * Finds the module of any node by walking `parent_id` up. A class or function id that has
 * no node of its own ("F:path#Name") falls back to its file. Build it once per map.
 */
export function moduleFinder(nodes: readonly TreeNode[]): (nodeId: string) => string | null {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  return (nodeId) => {
    let node = byId.get(nodeId);
    if (!node && nodeId.includes("#")) node = byId.get(nodeId.slice(0, nodeId.indexOf("#")));
    const seen = new Set<string>();
    while (node && !seen.has(node.id)) {
      if (node.level === "module") return node.id;
      seen.add(node.id);
      node = node.parent_id ? byId.get(node.parent_id) : undefined;
    }
    return null;
  };
}

/**
 * A readable name per node: the last part of its path, longer where two would match. A
 * module shows its folder and the one above it. The same rule the pipeline uses for the
 * names in finding titles, so the grid and the titles agree.
 */
export function shortNames(nodeIds: readonly string[]): Map<string, string> {
  const parts = (nodeId: string): string[] => {
    if (nodeId.includes("#")) return [nodeId.slice(nodeId.lastIndexOf("#") + 1)];
    const at = nodeId.indexOf(":");
    const split = (at >= 0 ? nodeId.slice(at + 1) : nodeId).split("/");
    return split.length ? split : [nodeId];
  };
  const unique = [...new Set(nodeIds)];
  const depth = new Map(
    unique.map((n) => [n, n.startsWith("M:") ? Math.min(2, parts(n).length) : 1] as const),
  );
  for (;;) {
    const names = new Map(unique.map((n) => [n, parts(n).slice(-depth.get(n)!).join("/")]));
    const count = new Map<string, number>();
    for (const name of names.values()) count.set(name, (count.get(name) ?? 0) + 1);
    const grow = unique.filter(
      (n) => count.get(names.get(n)!)! > 1 && depth.get(n)! < parts(n).length,
    );
    if (!grow.length) return names;
    for (const n of grow) depth.set(n, depth.get(n)! + 1);
  }
}

/** A square matrix in `order`, filled from cell counts; pairs outside the order are skipped. */
export function matrixOf(
  order: readonly string[],
  cells: readonly { src: string; dst: string; count: number }[],
): number[][] {
  const index = new Map(order.map((id, i) => [id, i]));
  const out = order.map(() => order.map(() => 0));
  for (const cell of cells) {
    const i = index.get(cell.src);
    const j = index.get(cell.dst);
    if (i !== undefined && j !== undefined) out[i]![j] = cell.count;
  }
  return out;
}

/** A copy of `matrix` with each change's `after` count put in its cell. */
export function applyCellChanges(
  matrix: readonly number[][],
  order: readonly string[],
  changes: readonly { src: string; dst: string; after: number }[],
): number[][] {
  const index = new Map(order.map((id, i) => [id, i]));
  const out = matrix.map((row) => [...row]);
  for (const change of changes) {
    const i = index.get(change.src);
    const j = index.get(change.dst);
    if (i !== undefined && j !== undefined) out[i]![j] = change.after;
  }
  return out;
}
