// Labels, colours and small formatters shared by every screen.
import type {
  FindingType,
  RepoBundle,
  Shape,
  SimulationKind,
  SourceKind,
  Status,
  Verdict,
} from "./types";

// Okabe-Ito categorical palette (colour-blind safe), spec §10.5
export const STATUS: Record<Status, { label: string; color: string; order: number; hint: string }> =
  {
    broken: { label: "Broken", color: "#D55E00", order: 0, hint: "Conformance below 90%" },
    slipping: {
      label: "Slipping",
      color: "#E69F00",
      order: 1,
      hint: "Fell by more than 1 point over the last two snapshots",
    },
    spreading: {
      label: "Spreading",
      color: "#CC79A7",
      order: 2,
      hint: "The number of modules the rule covers is growing",
    },
    mostly_holding: {
      label: "Mostly holding",
      color: "#56B4E9",
      order: 3,
      hint: "90% to 98%, stable",
    },
    holding: { label: "Holding", color: "#009E73", order: 4, hint: "Conformance at least 98%" },
  };

export const STATUS_ORDER: Status[] = [
  "broken",
  "slipping",
  "spreading",
  "mostly_holding",
  "holding",
];

export const TYPE: Record<FindingType, { label: string; group: string }> = {
  broken_rule: { label: "Broken rule", group: "Decision exception" },
  cheap_loop: { label: "Cheap loop to cut", group: "Decision exception" },
  foundation_on_features: { label: "Foundation on features", group: "Decision exception" },
  shaky_foundation: { label: "Shaky foundation", group: "Pressure point" },
  hidden_partners: { label: "Hidden partners", group: "Pressure point" },
  overloaded_class: { label: "Overloaded class", group: "Inside a file" },
  large_complex_changed: { label: "Large, complex, often changed", group: "Supporting detail" },
};

export const SHAPE: Record<Shape, string> = {
  forbid: "forbid(A, B)",
  only_via: "only_via(B, C)",
  direction: "direction(X, Y)",
  acyclic: "acyclic(scope)",
};

export const SOURCE: Record<SourceKind, string> = {
  enforced: "Enforced by the project",
  written: "Written decision",
  measured: "Measured habit",
  universal: "Universal",
};

export const VERDICT: Record<Verdict, string> = {
  misplaced_type: "Misplaced type",
  missing_api: "Missing API",
  legitimate_wiring: "Legitimate wiring",
  mixed_concerns: "Mixed concerns",
  single_concern: "Single concern",
  insufficient_evidence: "Insufficient evidence",
};

export const ACTION: Record<string, string> = {
  move_symbol: "Move symbol",
  route_through_api: "Route through API",
  invert_dependency: "Invert dependency",
  extract_interface: "Extract interface",
  split_by_responsibility: "Split by responsibility",
  none: "No change",
};

/** How each simulation kind is worded (spec.md §8.5). */
export const SIMULATION: Record<SimulationKind, { short: string; long: string }> = {
  "not-simulated": {
    short: "Not simulated",
    long: "Not simulated. Only moves and single-link removals are tried on the map.",
  },
  "nothing-changed": {
    short: "Not simulated",
    long: "Not simulated. Nothing on the map changed for this fix.",
  },
  "effect-if-removed": {
    short: "Effect if the link is removed",
    long: "Not tested: the map is shown with the link taken away.",
  },
  "link-remains": {
    short: "Simulated: the link remains",
    long: "Fix simulated: the link remains.",
  },
  "adds-exceptions": {
    short: "Simulated, adds exceptions",
    long: "Fix simulated: it creates new exceptions.",
  },
  checked: { short: "Checked by simulation", long: "Fix checked by simulation." },
};

/** The sentence shown where a finding has no fix (spec.md §8.7). */
export const NO_FIX_TEXT = "No improvement proposed.";

/** Said next to the simulated batch's loop counts, which are not the yardstick's pairs. */
export const BATCH_LOOPS_NOTE =
  "Loop counts here are the simulation's own, on its set of module links, so they differ from the two-way pairs yardstick.";

export const fmt = (n: number) => n.toLocaleString("en-US");
export const pct = (n: number, d = 1) => `${(n * 100).toFixed(d)}%`;

/**
 * "<host>/blob/<sha>/<path>#L<s>-L<e>", pinned to the end commit, or null for a private
 * repository (spec.md §4.4).
 */
export function hostLink(
  repo: Pick<RepoBundle, "host" | "endSha">,
  path: string,
  s?: number | null,
  e?: number | null,
): string | null {
  if (!repo.host) return null;
  const base = repo.host.replace(/\/+$/, "");
  const file = path.split("/").map(encodeURIComponent).join("/");
  const anchor = s ? `#L${s}${e && e !== s ? `-L${e}` : ""}` : "";
  return `${base}/blob/${repo.endSha}/${file}${anchor}`;
}

/** "<host>/commit/<sha>", or null for a private repository. */
export function commitLink(repo: Pick<RepoBundle, "host">, sha: string): string | null {
  if (!repo.host) return null;
  return `${repo.host.replace(/\/+$/, "")}/commit/${encodeURIComponent(sha)}`;
}

/**
 * "vscode://file/<localRoot>/<path>:<line>" for the reader's own clone, or null until the
 * reader has given the clone folder (see `cx/clone.ts`). The bundle holds no absolute path.
 */
export function editorLink(
  localRoot: string | null,
  path: string,
  line: number | null = 1,
): string | null {
  const root = (localRoot ?? "").trim().replace(/\\/g, "/").replace(/\/+$/, "");
  if (!root) return null;
  const rooted = root.startsWith("/") ? root : `/${root}`;
  return `vscode://file${rooted}/${path.replace(/^\/+/, "")}:${line ?? 1}`;
}

export function statusCounts(decisions: { status: Status }[]) {
  const out: Record<Status, number> = {
    broken: 0,
    slipping: 0,
    spreading: 0,
    mostly_holding: 0,
    holding: 0,
  };
  for (const d of decisions) out[d.status]++;
  return out;
}
