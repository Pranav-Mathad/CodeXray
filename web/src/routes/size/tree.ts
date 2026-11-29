// Pure helpers for the size screen: the module -> file tree, the table rows and sort, and the
// address-bar state. Everything is read from stored sizes; nothing is measured here.
//
// Line origin is read for production files only: other files are stored with a share of 0
// that means "not read", so they are shown as having no value, and the module share (stored
// over production lines) is multiplied by production lines only.
import type { FileSize, ModuleInfo } from "../../cx/types";

export interface SizeNode {
  id: string;
  label: string;
  /** Lines of code; for a module, the sum of its files, or its own count with no files. */
  value: number;
  share: number | null;
  children: SizeNode[];
}

export type Scope = "production" | "all";

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The share a file can be coloured by: production files only. */
export const fileShare = (f: FileSize): number | null =>
  f.kind === "production" ? f.postMarchShare : null;

/** Modules present at the end snapshot, each with its files in scope, sorted by id. */
export function buildTree(modules: ModuleInfo[], files: FileSize[] | null, scope: Scope): SizeNode {
  const byModule = new Map<string, FileSize[]>();
  for (const f of files ?? []) {
    if (f.loc <= 0 || (scope === "production" && f.kind !== "production")) continue;
    const list = byModule.get(f.module) ?? [];
    list.push(f);
    byModule.set(f.module, list);
  }
  const children = modules
    .filter((m) => m.presentAtEnd)
    .map((m): SizeNode => {
      const kids = (byModule.get(m.id) ?? [])
        .map((f) => ({
          id: `F:${f.path}`,
          label: f.path,
          value: f.loc,
          share: fileShare(f),
          children: [],
        }))
        .sort((a, b) => byText(a.id, b.id));
      // Without file nodes the module is drawn whole, from its own stored numbers.
      const value = files === null ? (m.loc ?? 0) : kids.reduce((s, k) => s + k.value, 0);
      return { id: m.id, label: m.name, value, share: m.postMarchShare, children: kids };
    })
    .filter((m) => m.value > 0)
    .sort((a, b) => byText(a.id, b.id));
  return {
    id: "root",
    label: "",
    value: children.reduce((s, c) => s + c.value, 0),
    share: null,
    children,
  };
}

/** One table row: the module's stored numbers plus two sums over its stored file sizes. */
export interface SizeRow {
  m: ModuleInfo;
  /** Lines in the module's production files; null without file nodes. */
  prodLoc: number | null;
  /** Production lines that arrived after the comparison date: production lines × stored share. */
  afterLines: number | null;
}

export function sizeRows(modules: ModuleInfo[], files: FileSize[] | null): SizeRow[] {
  const prod = new Map<string, number>();
  if (files) {
    for (const f of files) {
      if (f.kind === "production") prod.set(f.module, (prod.get(f.module) ?? 0) + f.loc);
    }
  }
  return modules.map((m) => {
    const prodLoc = files ? (prod.get(m.id) ?? 0) : null;
    return {
      m,
      prodLoc,
      afterLines: prodLoc !== null && m.postMarchShare !== null ? prodLoc * m.postMarchShare : null,
    };
  });
}

export const SORT_KEYS = [
  "name",
  "kind",
  "files",
  "loc",
  "prodLoc",
  "linksIn",
  "linksOut",
  "changes12m",
  "postMarchShare",
  "afterLines",
] as const;
export type SortKey = (typeof SORT_KEYS)[number];

function valueOf(r: SizeRow, key: SortKey): number | string | null {
  switch (key) {
    case "name":
      return r.m.name;
    case "kind":
      return r.m.kind;
    case "prodLoc":
      return r.prodLoc;
    case "afterLines":
      return r.afterLines;
    default:
      return r.m[key];
  }
}

/** A new array sorted by one column. Missing values go last; ties keep module-id order. */
export function sortRows(rows: SizeRow[], key: SortKey, descending: boolean): SizeRow[] {
  return [...rows].sort((a, b) => {
    const va = valueOf(a, key);
    const vb = valueOf(b, key);
    if (va === null && vb !== null) return 1;
    if (vb === null && va !== null) return -1;
    let diff = 0;
    if (typeof va === "number" && typeof vb === "number") diff = va - vb;
    else if (va !== null && vb !== null) diff = byText(String(va), String(vb));
    if (descending) diff = -diff;
    return diff !== 0 ? diff : byText(a.m.id, b.m.id);
  });
}

export interface SizeState {
  sort: SortKey;
  descending: boolean;
  module: string | null;
  scope: Scope;
}

export const DEFAULT_SORT: SortKey = "loc";

const naturalDescending = (key: SortKey) => key !== "name" && key !== "kind";

/** Reads `sort`, `dir`, `module` and `files` from the address; unknown values read as defaults. */
export function readSizeState(params: URLSearchParams, moduleIds: readonly string[]): SizeState {
  const s = params.get("sort");
  const sort = (SORT_KEYS as readonly string[]).includes(s ?? "") ? (s as SortKey) : DEFAULT_SORT;
  const dir = params.get("dir");
  const descending = dir === "asc" ? false : dir === "desc" ? true : naturalDescending(sort);
  const m = params.get("module");
  return {
    sort,
    descending,
    module: m && moduleIds.includes(m) ? m : null,
    scope: params.get("files") === "all" ? "all" : "production",
  };
}

/** The search parameters for a size state; defaults are left out. */
export function sizeParams(state: SizeState): URLSearchParams {
  const out = new URLSearchParams();
  if (state.scope === "all") out.set("files", "all");
  if (state.sort !== DEFAULT_SORT) out.set("sort", state.sort);
  if (state.descending !== naturalDescending(state.sort)) {
    out.set("dir", state.descending ? "desc" : "asc");
  }
  if (state.module) out.set("module", state.module);
  return out;
}
