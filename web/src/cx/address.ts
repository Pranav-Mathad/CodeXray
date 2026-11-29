// Every view has an address (spec.md §10.3). These build the paths after the "#" and read
// and write the Map's search parameters, so reloading or sharing a link restores the view.

export type RepoTab = "journeys" | "decisions" | "findings" | "map" | "change" | "trust" | "size";

const seg = (s: string) => encodeURIComponent(s);

/** "/r/<repo>" for the overview, "/r/<repo>/<tab>" for any other tab. */
export function repoPath(repoId: string, tab?: RepoTab): string {
  return tab ? `/r/${seg(repoId)}/${tab}` : `/r/${seg(repoId)}`;
}

/** "/r/<repo>/findings/<slug>". */
export function findingPath(repoId: string, slug: string): string {
  return `/r/${seg(repoId)}/findings/${seg(slug)}`;
}

/** Which grid the Map shows: the before date, the end snapshot, or after the fix batch. */
export type MapView = "before" | "now" | "after";
export const MAP_VIEWS: readonly MapView[] = ["before", "now", "after"];
export const DEFAULT_MAP_VIEW: MapView = "now";

export interface MapState {
  view: MapView;
  /** The selected cell as [source module id, target module id], or null. */
  cell: [string, string] | null;
  /** Slug of the finding whose cells are emphasised (`finding=`), or null. */
  finding: string | null;
  /** Slug of the finding whose simulated fix is shown on the grid (`fix=`), or null. */
  fix: string | null;
}

const paramsOf = (search: string | URLSearchParams): URLSearchParams =>
  typeof search === "string" ? new URLSearchParams(search) : search;

/** `view=before|now|after`; anything else reads as the default, "now". */
export function readMapView(search: string | URLSearchParams): MapView {
  const v = paramsOf(search).get("view");
  return (MAP_VIEWS as readonly string[]).includes(v ?? "") ? (v as MapView) : DEFAULT_MAP_VIEW;
}

/**
 * `cell=<srcModuleId>,<dstModuleId>`. Module ids may themselves hold a comma, so the value
 * is split only where both halves are known module ids. Returns null when no split matches.
 */
export function readMapCell(
  search: string | URLSearchParams,
  moduleIds: readonly string[],
): [string, string] | null {
  const raw = paramsOf(search).get("cell");
  if (!raw) return null;
  const known = new Set(moduleIds);
  // Try every comma, left to right, so the result is the same on every run.
  for (let i = raw.indexOf(","); i >= 0; i = raw.indexOf(",", i + 1)) {
    const src = raw.slice(0, i);
    const dst = raw.slice(i + 1);
    if (known.has(src) && known.has(dst)) return [src, dst];
  }
  return null;
}

/** `finding=<slug>`: the finding whose cells the Map emphasises; empty reads as null. */
export function readMapFinding(search: string | URLSearchParams): string | null {
  return paramsOf(search).get("finding") || null;
}

/** `fix=<slug>`: the finding whose simulated fix the Map draws; empty reads as null. */
export function readMapFix(search: string | URLSearchParams): string | null {
  return paramsOf(search).get("fix") || null;
}

export function readMapState(
  search: string | URLSearchParams,
  moduleIds: readonly string[],
): MapState {
  return {
    view: readMapView(search),
    cell: readMapCell(search, moduleIds),
    finding: readMapFinding(search),
    fix: readMapFix(search),
  };
}

// Encodes a query value but keeps ",", ":" and "/" readable; all three are allowed there.
const queryValue = (v: string) =>
  encodeURIComponent(v).replace(/%2C/gi, ",").replace(/%3A/gi, ":").replace(/%2F/gi, "/");

/**
 * The search string for a Map state, for example "?view=before&cell=M:a,M:b". The default
 * view, an empty cell and an empty finding or fix are left out; with nothing to say it
 * returns "". The parameters always come in the order view, cell, finding, fix.
 */
export function mapSearch(state: Partial<MapState>): string {
  const parts: string[] = [];
  if (state.view && state.view !== DEFAULT_MAP_VIEW) parts.push(`view=${queryValue(state.view)}`);
  if (state.cell) parts.push(`cell=${queryValue(`${state.cell[0]},${state.cell[1]}`)}`);
  if (state.finding) parts.push(`finding=${queryValue(state.finding)}`);
  if (state.fix) parts.push(`fix=${queryValue(state.fix)}`);
  return parts.length ? `?${parts.join("&")}` : "";
}

/** The current search string with some of the Map state replaced. */
export function withMapState(
  search: string | URLSearchParams,
  moduleIds: readonly string[],
  patch: Partial<MapState>,
): string {
  return mapSearch({ ...readMapState(search, moduleIds), ...patch });
}

/** "/r/<repo>/map" with the given view and cell. */
export function mapPath(repoId: string, state: Partial<MapState> = {}): string {
  return `${repoPath(repoId, "map")}${mapSearch(state)}`;
}
