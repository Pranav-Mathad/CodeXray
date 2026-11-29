// What the module grid draws for each view, built from stored values only. Nothing here
// counts links or recomputes a yardstick; it only places stored counts in the grid order.
import { applyCellChanges } from "../../cx/grid";
import type { CellChange, Finding, RepoBundle } from "../../cx/types";

/** A cell's place in a grid of `n` modules, as one number: row × n + column. */
export const cellIndex = (n: number, i: number, j: number): number => i * n + j;

/** One stored cell change, placed on the grid where both modules are on it. */
export interface PlacedChange extends CellChange {
  /** Row and column in the grid order; null when the module is not on the grid. */
  i: number | null;
  j: number | null;
  /** The grid's own count for the cell now; null when the cell is not on the grid. */
  gridCount: number | null;
}

export interface GridPicture {
  /** The counts the cells are coloured by. */
  values: number[][];
  /** True when `values` holds stored after-counts instead of the Now counts. */
  redrawn: boolean;
  /** On-grid cells a change touches, by `cellIndex`. */
  changed: Map<number, { before: number; after: number }>;
  /** Every stored change, in stored order, for listing. */
  changes: PlacedChange[];
}

export function placeChanges(repo: RepoBundle, changes: readonly CellChange[]): PlacedChange[] {
  const index = moduleIndex(repo);
  return changes.map((c) => {
    const i = index.get(c.src) ?? null;
    const j = index.get(c.dst) ?? null;
    return { ...c, i, j, gridCount: i !== null && j !== null ? repo.matrix[i]![j]! : null };
  });
}

const indexCache = new WeakMap<RepoBundle, Map<string, number>>();

/** Module id to its place in the grid order. */
export function moduleIndex(repo: RepoBundle): Map<string, number> {
  let index = indexCache.get(repo);
  if (!index) {
    index = new Map(repo.modules.map((m, i) => [m.id, i]));
    indexCache.set(repo, index);
  }
  return index;
}

function changedMap(n: number, placed: readonly PlacedChange[]) {
  const out = new Map<number, { before: number; after: number }>();
  for (const c of placed) {
    if (c.i === null || c.j === null) continue;
    out.set(cellIndex(n, c.i, c.j), { before: c.before, after: c.after });
  }
  return out;
}

export type PictureMode =
  { kind: "before" } | { kind: "now" } | { kind: "after" } | { kind: "fix"; finding: Finding };

/**
 * The grid for one view. The after-fixes view and a tried fix recolour the grid only when
 * the stored change counts start from the grid's own counts (`onGrid`); otherwise the Now
 * colours stay and the changes are only outlined and listed.
 */
export function pictureFor(repo: RepoBundle, mode: PictureMode): GridPicture {
  const n = repo.modules.length;
  if (mode.kind === "before") {
    return { values: repo.matrixBefore, redrawn: false, changed: new Map(), changes: [] };
  }
  if (mode.kind === "after" && repo.batch) {
    const changes = placeChanges(repo, repo.batch.cellChanges);
    const redrawn = repo.matrixFixed !== null;
    return {
      values: repo.matrixFixed ?? repo.matrix,
      redrawn,
      changed: changedMap(n, changes),
      changes,
    };
  }
  if (mode.kind === "fix" && mode.finding.simulation?.simulated) {
    const sim = mode.finding.simulation;
    const changes = placeChanges(repo, sim.cellChanges);
    const ids = repo.modules.map((m) => m.id);
    return {
      values: sim.onGrid ? applyCellChanges(repo.matrix, ids, sim.cellChanges) : repo.matrix,
      redrawn: sim.onGrid,
      changed: changedMap(n, changes),
      changes,
    };
  }
  return { values: repo.matrix, redrawn: false, changed: new Map(), changes: [] };
}

const maxCache = new WeakMap<RepoBundle, number>();

/**
 * The largest count over every grid the Map can show, so one colour means the same number
 * of links in every view.
 */
export function gridMax(repo: RepoBundle): number {
  let max = maxCache.get(repo);
  if (max === undefined) {
    max = 1;
    for (const m of [repo.matrix, repo.matrixBefore, repo.matrixFixed]) {
      if (!m) continue;
      for (const row of m) for (const v of row) if (v > max) max = v;
    }
    maxCache.set(repo, max);
  }
  return max;
}

/**
 * Cells of the ten top-ranked findings, by `cellIndex`, each with the best-ranked finding
 * it belongs to.
 */
export function topFindingCells(repo: RepoBundle): Map<number, Finding> {
  const n = repo.modules.length;
  const index = moduleIndex(repo);
  const out = new Map<number, Finding>();
  for (const f of repo.findings) {
    for (const [src, dst] of f.cells) {
      const i = index.get(src);
      const j = index.get(dst);
      if (i === undefined || j === undefined) continue;
      const key = cellIndex(n, i, j);
      const held = out.get(key);
      if (!held || f.rank < held.rank) out.set(key, f);
    }
  }
  return out;
}

/** The finding with this slug, among the top ten and the supporting ones. */
export function findingBySlug(repo: RepoBundle, slug: string | null): Finding | null {
  if (!slug) return null;
  return (
    repo.findings.find((f) => f.slug === slug) ??
    repo.supporting.find((f) => f.slug === slug) ??
    null
  );
}

/** How many changed cells cannot be drawn on the grid, and why, from stored counts. */
export function offGridCounts(changes: readonly PlacedChange[]) {
  let notOnGrid = 0;
  let otherCount = 0;
  for (const c of changes) {
    if (c.gridCount === null) notOnGrid++;
    else if (c.gridCount !== c.before) otherCount++;
  }
  return { total: changes.length, notOnGrid, otherCount };
}
