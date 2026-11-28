// The address bar is the only state shared between screens (spec.md §10.3): every view
// has a permanent link, and the same view always gives the same link.
import { useMemo } from "react";
import { useSearchParams } from "react-router";

export interface View {
  finding?: string;
  /** "<src>~<dst>", two module node ids. */
  cell?: string;
  /** "<blob_sha>:<start>-<end>", a line range in one file. */
  at?: string;
  /** Snapshot date. */
  snapshot?: string;
  fix?: "one" | "all";
  ai?: "off";
}

// The order parameters are written in. Changing it changes every link.
const KEYS = ["finding", "cell", "at", "snapshot", "fix", "ai"] as const;
type Key = (typeof KEYS)[number];
const IS_KEY = new Set<string>(KEYS);

function readView(params: URLSearchParams): View {
  const view: View = {};
  for (const key of KEYS) {
    const value = params.get(key);
    if (!value) continue;
    if (key === "fix") {
      if (value === "one" || value === "all") view.fix = value;
    } else if (key === "ai") {
      if (value === "off") view.ai = value;
    } else {
      view[key] = value;
    }
  }
  return view;
}

/** The view's parameters in fixed order, then any other parameters as they were. */
function writeView(view: View, others?: URLSearchParams): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of KEYS) {
    const value = view[key as Key];
    if (value) params.append(key, value);
  }
  others?.forEach((value, key) => {
    if (!IS_KEY.has(key)) params.append(key, value);
  });
  return params;
}

export function useView(): View {
  const [params] = useSearchParams();
  const search = params.toString();
  // A new object only when the address really changes.
  return useMemo(() => readView(new URLSearchParams(search)), [search]);
}

/** Merges a patch into the current address. A key set to `undefined` is removed. */
export function useSetView(): (patch: Partial<View>) => void {
  const [, setParams] = useSearchParams();
  return (patch) =>
    setParams((current) => {
      const next: View = { ...readView(current) };
      for (const [key, value] of Object.entries(patch) as [Key, string | undefined][]) {
        if (value === undefined) delete next[key];
        else Object.assign(next, { [key]: value });
      }
      return writeView(next, current);
    });
}

/** A link to one screen of one repository, for example "/fixture/grid?finding=F1". */
export function viewLink(repoId: string, screenPath: string, view: View = {}): string {
  const search = writeView(view).toString();
  const path = `/${encodeURIComponent(repoId)}/${encodeURIComponent(screenPath)}`;
  return search ? `${path}?${search}` : path;
}
