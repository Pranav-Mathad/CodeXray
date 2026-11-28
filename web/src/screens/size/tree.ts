// Pure helpers for the size map: the repo -> module -> file tree, and sorting the table.
import type { Node, NodeStats } from "../../contracts/generated";

export interface TreeNode {
  id: string;
  label: string;
  value: number;
  children: TreeNode[];
}

/**
 * repo -> modules -> files, value = lines of code. A leaf keeps its own `loc`; a parent's
 * value is the sum of its children, or its own `loc` when it has none. Children are sorted
 * by id so the drawing is the same on every run.
 */
export function buildTree(nodes: Node[]): TreeNode {
  const children = new Map<string, Node[]>();
  for (const node of nodes) {
    if (!node.parent_id) continue;
    children.set(node.parent_id, [...(children.get(node.parent_id) ?? []), node]);
  }
  const root = nodes.find((n) => n.level === "repo") ?? nodes.find((n) => !n.parent_id);
  if (!root) return { id: "root", label: "", value: 0, children: [] };

  const build = (node: Node): TreeNode => {
    const kids = (children.get(node.id) ?? [])
      .filter(
        (child) => child.level === "module" || child.level === "folder" || child.level === "file",
      )
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(build);
    const value = kids.length > 0 ? kids.reduce((sum, kid) => sum + kid.value, 0) : node.loc;
    return { id: node.id, label: node.path, value, children: kids };
  };
  return build(root);
}

export type SortKey = keyof Omit<NodeStats, "node_id">;

/** A new array, sorted by one column; ties keep node-id order, so the sort is stable. */
export function sortStats(rows: NodeStats[], key: SortKey, descending: boolean): NodeStats[] {
  return [...rows].sort((a, b) => {
    const diff = descending ? b[key] - a[key] : a[key] - b[key];
    return diff !== 0 ? diff : a.node_id.localeCompare(b.node_id);
  });
}
