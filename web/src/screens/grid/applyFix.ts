// Applies a simulated fix to the grid's cells (spec.md §8.5). Pure: the input is never
// changed, so switching the fix off simply draws the original cells again.
import type { CellChange } from "../../contracts/generated";
import { cellKey } from "./cells";
import type { MatrixCell } from "./MatrixCanvas";

/** A new array: a cell whose `after` is 0 is removed; a cell that did not exist is added. */
export function applyChanges(cells: MatrixCell[], changes: CellChange[]): MatrixCell[] {
  const after = new Map(changes.map((change) => [cellKey(change.src, change.dst), change.after]));
  const out: MatrixCell[] = [];
  const seen = new Set<string>();
  for (const cell of cells) {
    const key = cellKey(cell.src, cell.dst);
    seen.add(key);
    const count = after.has(key) ? after.get(key)! : cell.count;
    if (count > 0) out.push({ ...cell, count });
  }
  for (const change of changes) {
    const key = cellKey(change.src, change.dst);
    if (!seen.has(key) && change.after > 0) {
      out.push({ src: change.src, dst: change.dst, count: change.after });
      seen.add(key);
    }
  }
  return out;
}

/** The `changed` map MatrixCanvas draws markers from. */
export function changeMap(changes: CellChange[]): Map<string, { before: number; after: number }> {
  return new Map(
    changes.map((change) => [
      cellKey(change.src, change.dst),
      { before: change.before, after: change.after },
    ]),
  );
}
