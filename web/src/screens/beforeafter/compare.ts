// Pure helpers for the before-and-after screen (spec.md §12). Both dates share one
// module order, so switching dates changes colours only, never positions (§10.4).
import type { BeforeAfterFile } from "../../contracts/generated";
import { cellKey } from "../grid/cells";
import type { MatrixCell } from "../grid/MatrixCanvas";

export type Side = "before" | "after";

/** The cells at one date; zero-count cells dropped. */
export function cellsAt(file: BeforeAfterFile, which: Side): MatrixCell[] {
  return file.cells
    .map((cell) => ({ src: cell.src, dst: cell.dst, count: cell[which] }))
    .filter((cell) => cell.count > 0);
}

/** Every cell whose count differs between the two dates. */
export function changedCells(
  file: BeforeAfterFile,
): Map<string, { before: number; after: number }> {
  const out = new Map<string, { before: number; after: number }>();
  for (const cell of file.cells) {
    if (cell.before !== cell.after) {
      out.set(cellKey(cell.src, cell.dst), { before: cell.before, after: cell.after });
    }
  }
  return out;
}

/**
 * The change markers as seen from one side. MatrixCanvas empties a cell whose `after` is 0,
 * so on the earlier date the pair is flipped: a dashed cell then means "absent here, present
 * at the other date" on both sides, and a corner mark means "the count differs".
 */
export function changedFrom(
  changes: Map<string, { before: number; after: number }>,
  which: Side,
): Map<string, { before: number; after: number }> {
  if (which === "after") return changes;
  const out = new Map<string, { before: number; after: number }>();
  for (const [key, change] of changes) out.set(key, { before: change.after, after: change.before });
  return out;
}

/** "against_the_grain_share" to "Against-the-grain share", for yardstick names. */
export function yardstickLabel(name: string): string {
  const words = name
    .replace(/_/g, " ")
    .replace(/against the grain/, "against-the-grain")
    .replace(/two way/, "two-way")
    .replace(/\bper kloc\b/, "per 1,000 lines");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Shares print as percentages, counts as whole numbers. */
export function yardstickValue(name: string, value: number): string {
  if (/share|ratio/.test(name)) return `${(value * 100).toFixed(value < 0.1 ? 2 : 1)}%`;
  return Number.isInteger(value) ? value.toLocaleString("en-US") : value.toFixed(2);
}
