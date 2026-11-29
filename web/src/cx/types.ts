// The shape the screens read. Built from a real bundle by `data/adapt.ts`; nothing here is
// measured or computed by the app beyond arithmetic on stored values. A value the bundle
// does not hold is `null`, never 0, so a screen can say it is not measured.

export type Status = "holding" | "mostly_holding" | "spreading" | "slipping" | "broken";
export type Shape = "forbid" | "only_via" | "direction" | "acyclic";
/** `measured` is the bundle's `habit` source kind (spec.md §9.1, "measured habit"). */
export type SourceKind = "enforced" | "written" | "measured" | "universal";
export type FindingType =
  | "broken_rule"
  | "cheap_loop"
  | "foundation_on_features"
  | "shaky_foundation"
  | "hidden_partners"
  | "overloaded_class"
  | "large_complex_changed";

export type Verdict =
  | "misplaced_type"
  | "missing_api"
  | "legitimate_wiring"
  | "mixed_concerns"
  | "single_concern"
  | "insufficient_evidence";

export type FixAction =
  | "move_symbol"
  | "route_through_api"
  | "invert_dependency"
  | "extract_interface"
  | "split_by_responsibility"
  | "none";

export type Confidence = "low" | "medium" | "high";
export type TextSource = "ai" | "computed";

/** What a finding's stored simulation can be said to show (spec.md §8.5). */
export type SimulationKind =
  | "not-simulated"
  | "nothing-changed"
  | "effect-if-removed"
  | "link-remains"
  | "adds-exceptions"
  | "checked";

export interface SeriesPoint {
  date: string;
  value: number;
}

export interface ModuleInfo {
  /** Position in the one grid order (`before_after.module_order`). */
  index: number;
  id: string;
  /** Full path of the module folder. */
  path: string;
  /** Short display name: the last part of the path, longer where two would match. */
  name: string;
  /** False for a module that exists only at the before date: its numbers are then null. */
  presentAtEnd: boolean;
  kind: "production" | "test" | "generated" | null;
  /** Lines in the module at the end snapshot, all file kinds. */
  loc: number | null;
  files: number | null;
  linksIn: number | null;
  linksOut: number | null;
  /** linksOut ÷ (linksIn + linksOut) (spec.md §9.3); null with no links or no stats. */
  instability: number | null;
  changes12m: number | null;
  /** Share of the module's lines that arrived after the sponsor date, 0 to 1. */
  postMarchShare: number | null;
  /** Not in the bundle. */
  aiMarkedShare: number | null;
  description: { text: string; source: TextSource } | null;
}

export interface DecisionPoint {
  date: string;
  sha: string;
  status: Status;
  conformance: number;
  perKloc: number;
  exceptions: number;
  opportunities: number;
  modulesCovered: number;
}

export interface Decision {
  id: string;
  statement: string;
  shape: Shape;
  /** The shape's arguments as one readable string, for example `from=M:a, to=[M:b, M:c]`. */
  args: string;
  /** The same arguments, one entry per key in stored order. */
  argList: { key: string; values: string[] }[];
  source: { kind: SourceKind; path: string | null; lines: [number, number] | null };
  /** The rule's authority as stored on its findings (priority.A); null when no finding cites it. */
  authority: number | null;
  // Values at the end snapshot.
  status: Status;
  conformance: number;
  opportunities: number;
  exceptions: number;
  perKloc: number;
  modulesCovered: number;
  proposedBy: "ai" | "computed" | "hand";
  reviewed: boolean;
  /** One point per checked snapshot date, oldest first. */
  series: DecisionPoint[];
  /** Number of the project's own allowed exceptions. */
  allowed: number;
}

export interface WrittenDecision {
  id: string;
  statement: string;
  /** The source path, or the source kind's label when there is no path. */
  source: string;
  sourceKind: SourceKind;
  sourcePath: string | null;
  lines: [number, number] | null;
  /** Why it is not in the checked list, as a computed sentence. */
  reason: string;
  /** Who wrote the statement: job A ("ai"), the pipeline ("computed") or a person ("hand"). */
  proposedBy: "ai" | "computed" | "hand";
}

/** One file on the map at the end snapshot, for the size map. */
export interface FileSize {
  path: string;
  /** Module id the file belongs to. */
  module: string;
  kind: "production" | "test" | "generated";
  loc: number;
  /** Share of the file's lines that arrived after the sponsor date, 0 to 1; null without stats. */
  postMarchShare: number | null;
  changes12m: number | null;
}

/** Proof for one fact (spec.md §4.4). Code is loaded on demand by `blobSha`. */
export interface Evidence {
  id: string;
  kind: "lines" | "commits";
  blobSha: string | null;
  path: string | null;
  startLine: number | null;
  endLine: number | null;
  role: string;
  commits: string[];
  snapshotSha: string;
}

export interface Fact {
  key: string;
  value: number | string | boolean;
  unit: string | null;
  source: string;
}

/** Job B's text. Present only when it passed every check of spec.md §8.4. */
export interface Judgement {
  verdict: Verdict;
  confidence: Confidence;
  claim: string;
  fixText: string;
  action: FixAction;
  symbol: string | null;
  from: string | null;
  to: string | null;
  /** For example "3 of 3": votes that agree with the verdict, of all votes. Empty with no votes. */
  votes: string;
  voteList: Verdict[];
  /** Number of citations; all of them passed the checks, so `citationsChecked` equals it. */
  citations: number;
  /** The first citation as a file and its lines, or null when it names no file. */
  firstCite: { path: string; startLine: number; endLine: number } | null;
  citationsChecked: number;
  model: string | null;
}

export interface CellChange {
  src: string;
  dst: string;
  before: number;
  after: number;
}

export interface Simulation {
  simulated: boolean;
  targetLinkRemoved: boolean;
  loopsBefore: number | null;
  loopsAfter: number | null;
  linksRemoved: number;
  linksAdded: number;
  newExceptions: string[];
  cellChanges: CellChange[];
  /**
   * True when every change's `before` equals the grid's count for that cell, so `after`
   * can be drawn on the grid. False when the simulation counted links on another basis.
   */
  onGrid: boolean;
  /** What this simulation can be said to show, decided once for every screen. */
  kind: SimulationKind;
}

export interface Finding {
  /** The pipeline's id: repo, type and sorted targets (spec.md §11.2). */
  id: string;
  /** URL-safe short hash of `id`, stable across runs. */
  slug: string;
  rank: number;
  type: FindingType;
  decisionId: string | null;
  title: string;
  /** The fixed sentence built from facts (spec.md §8.7). Always present. */
  summary: string;
  /** Each target with the module it belongs to, or null when it is in none. */
  targets: { nodeId: string; role: string; module: string | null }[];
  /** Module ids the targets belong to, in grid order. */
  modules: string[];
  facts: Fact[];
  evidence: Evidence[];
  priority: { S: number; R: number; P: number; A: number; ease: number; score: number };
  trend: {
    firstSeen: string;
    status: "new_since_2025_03" | "worse" | "better" | "unchanged";
    series: SeriesPoint[];
  };
  origin: { linesAfter: number; linesAiMarked: number; note: string };
  linkQuality: { how: string; agreement: number | null } | null;
  /** Null when there is no AI text that passed the checks: show `summary` instead. */
  judgement: Judgement | null;
  /** The template's fix (spec.md §8.7), when the pipeline stored one. */
  computedFix: { text: string; action: FixAction } | null;
  simulation: Simulation | null;
  caveats: string[];
  /** Grid cells `[src, dst]` (module ids) that exist between the finding's modules. */
  cells: [string, string][];
  /** Ids of other findings that share a target node, by rank. */
  related: string[];
  /**
   * Close-up positions stored when the bundle was built (`layouts.json`, spec.md §10.4),
   * one per module node, in stored order. Null when the bundle holds none for this finding.
   */
  layout: { nodeId: string; x: number; y: number }[] | null;
}

/** Links behind one grid cell at the end snapshot: the true count and a capped sample. */
export interface CellLinks {
  src: string;
  dst: string;
  count: number;
  how: string;
  kind: string;
  /** File and line records, at most the number the pipeline keeps per link. */
  refs: Evidence[];
}

export interface StructuralEvent {
  id: string;
  kind: "restructuring" | "link_added" | "link_removed" | "module_added" | "module_removed";
  title: string;
  label: "planned" | "no_stated_intent";
  basis: "same_code_old_layout" | "restructuring_commit" | "decision_document" | "pr_goal" | null;
  source: TextSource;
  evidence: Evidence[];
  /** Interval start and end, only where the id format defines them; otherwise null. */
  fromDate: string | null;
  date: string | null;
}

export interface Hotspot {
  path: string;
  nodeId: string;
  /** Module id, through the file's parent. */
  module: string | null;
  moduleName: string | null;
  z: number;
  /** Changes in the recent window (the last 3 months, spec.md §12.2). */
  recent: number;
  /** Expected changes in a window of the same length, from the prior months. */
  prior: number;
}

export interface LinkChange {
  src: string;
  dst: string;
  label: "expected_found" | "found_not_expected" | "expected_missing";
  count: number;
  note: string;
}

export interface CoverageRow {
  language: string;
  files: number;
  unread: number;
  /** Shares of imports, 0 to 1. */
  linked: number;
  outside: number;
  unexplained: number;
  linkAgreement: number | null;
  /** Not in the bundle. */
  fileAgreement: number | null;
  moduleAgreement: number | null;
}

export interface StabilityRow {
  test: string;
  top5: number;
  top10: number;
  rbo: number;
  note: string | null;
}

export interface UsageRow {
  job: "A" | "B" | "C";
  model: string;
  calls: number;
  tokensIn: number;
  tokensOut: number;
  /** Calls served from the cache. */
  cached: number;
  cachedInputTokens: number;
  cost: number;
}

export interface Yardstick {
  name: string;
  unit: string | null;
  /** Value at the end snapshot, from `report.yardsticks`. */
  now: number | null;
  /** Value at the before date of the comparison, from the stored series. */
  before: number | null;
  series: SeriesPoint[];
}

export interface Batch {
  fixesApplied: number;
  fixesSkipped: number;
  loopsBefore: number;
  loopsAfter: number;
  linksRemoved: number;
  linksAdded: number;
  newExceptions: string[];
  cellChanges: CellChange[];
  /** As `Simulation.onGrid`: whether the changes' `before` counts equal the grid's. */
  onGrid: boolean;
}

export interface RepoBundle {
  id: string;
  /** For example "owner/project". */
  name: string;
  /** The last part of `name`. */
  short: string;
  synthetic: boolean;
  /** Public host URL, or null for a private repository. */
  host: string | null;
  /** Bundle folder URL, for loading cited code. */
  folder: string;
  languages: string[];
  endSha: string;
  snapshotDate: string;
  paramsHash: string;
  /** Not in the bundle. */
  rulesHash: string | null;
  sponsorDate: string | null;
  /** The detected adoption date, null when none was detected. */
  adoptionDate: string | null;
  /** Not in the bundle. */
  adoptionEvidence: string | null;
  /** The two dates the before-and-after views compare. */
  beforeDate: string;
  afterDate: string;
  /** Lines and number of production files at the end snapshot. */
  prodLoc: number;
  prodFiles: number;
  /** Ranking weights (spec.md §11.1), for showing the formula. */
  weights: Record<string, number>;
  modules: ModuleInfo[];
  /** Links per cell, rows use columns, in `modules` order, at the end and before dates. */
  matrix: number[][];
  matrixBefore: number[][];
  /**
   * `matrix` with the batch's `after` counts put in. Null with no batch, and null when
   * `batch.onGrid` is false: the batch then counted links on another basis, and its
   * numbers cannot be drawn on this grid without inventing counts.
   */
  matrixFixed: number[][] | null;
  /** Keyed by `cellKey(src, dst)`. */
  cellLinks: Record<string, CellLinks>;
  decisions: Decision[];
  written: WrittenDecision[];
  /** Ranks 1 to 10, in the pipeline's order. */
  findings: Finding[];
  /** Every other finding, in rank order. */
  supporting: Finding[];
  yardsticks: {
    againstGrain: Yardstick;
    againstGrainShare: Yardstick;
    twoWayPairs: Yardstick;
    perKloc: Yardstick;
    crossModule: Yardstick;
  };
  /** Every stored yardstick series, by stored name. */
  yardstickSeries: Record<string, SeriesPoint[]>;
  /** Against-the-grain share at every snapshot date. */
  grainSeries: SeriesPoint[];
  batch: Batch | null;
  events: StructuralEvent[];
  hotspots: Hotspot[];
  /** Not in the bundle. */
  linkChanges: LinkChange[] | null;
  aiRisk:
    | { band: string; aiMarked: number; noSignal: number; aiCount: number; noSignalCount: number }[]
    | null;
  aiShareSeries: SeriesPoint[] | null;
  coverage: CoverageRow[];
  silentMiss: number | null;
  blindSpots: string[];
  stability: StabilityRow[];
  usage: UsageRow[];
  healthy: { decisionId: string; evidence: string }[];
  /** Snapshot dates, oldest first. */
  snapshots: string[];
  /** Every file on the map at the end snapshot, by path; null when the map lists no file. */
  fileSizes: FileSize[] | null;
}

/** What the landing page and the repository switcher need, from two small files. */
export interface RepoSummary {
  id: string;
  /** The bundle list's label. */
  label: string;
  name: string;
  synthetic: boolean;
  snapshotDate: string | null;
  statusCounts: Record<Status, number>;
}

/**
 * A repository card on the landing page: the summary plus what `report.json` and
 * `before_after.json` hold. Lines and module counts need the map and are not part of it.
 */
export interface RepoCard extends RepoSummary {
  languages: string[];
  sponsorDate: string | null;
  /** The before date of the comparison. */
  beforeDate: string;
  againstGrainShare: Yardstick;
}

/** The rank-1 finding of a repository, read from `findings.json` alone. */
export interface FixFirst {
  rank: number;
  title: string;
  slug: string;
}
