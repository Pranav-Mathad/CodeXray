/* Generated from schemas/codexray.schema.json by `make contracts`. Do not edit by hand. */

/**
 * Generated from src/codexray/core/contracts.py. Do not edit by hand.
 */
export interface CodeXrayContracts {
  BatchSimulation?: BatchSimulation;
  BundleIndex?: BundleIndex;
  BundleList?: BundleList;
  Decision?: Decision;
  DecisionCheck?: DecisionCheck;
  DecisionsFile?: DecisionsFile;
  Edge?: Edge;
  Evidence?: Evidence;
  Finding?: Finding;
  FindingsFile?: FindingsFile;
  Judgement?: Judgement;
  Manifest?: Manifest;
  MapFile?: MapFile;
  Node?: Node;
  Simulation?: Simulation;
  UsageEntry?: UsageEntry;
  UsageFile?: UsageFile;
}
/**
 * `simulation_batch.json`: every cheap-loop fix applied together, in finding-id order.
 *
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "BatchSimulation".
 */
export interface BatchSimulation {
  fixes_applied: number;
  fixes_skipped: number;
  links_added: number;
  links_removed: number;
  loops_after: number;
  loops_before: number;
  new_exceptions: string[];
  type: "cheap_loop";
}
/**
 * `index.json` of one repo's web bundle. Draft v1, owned jointly by report and web.
 *
 * `host_url` is None for a private repository; the app then offers only the
 * "open in editor" link (spec.md §4.4).
 *
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "BundleIndex".
 */
export interface BundleIndex {
  end_sha: string;
  files: {
    [k: string]: string;
  };
  host_url: string | null;
  params_hash: string;
  repo: string;
  repo_id: string;
  schema: "codexray.bundle/1";
  snapshots: SnapshotRef[];
  synthetic: boolean;
}
/**
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "SnapshotRef".
 */
export interface SnapshotRef {
  date: string;
  role: "quarter" | "sponsor_date" | "end";
  sha: string;
}
/**
 * `bundles/index.json`: which repo bundles the web app can open.
 *
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "BundleList".
 */
export interface BundleList {
  bundles: BundleListEntry[];
  schema: "codexray.bundles/1";
}
/**
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "BundleListEntry".
 */
export interface BundleListEntry {
  label: string;
  path: string;
  repo_id: string;
}
/**
 * A rule the team chose about structure.
 *
 * `shape` is None for a decision that is written down but not machine-checkable. Such a
 * decision is listed in the report and never produces a finding.
 *
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "Decision".
 */
export interface Decision {
  args: {
    [k: string]: unknown;
  };
  exceptions_allowed: unknown[];
  id: string;
  proposed_by: "ai" | "computed" | "hand";
  reviewed: boolean;
  scope: {
    [k: string]: unknown;
  };
  shape: ("forbid" | "only_via" | "direction" | "acyclic") | null;
  source: DecisionSource;
  statement: string;
}
/**
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "DecisionSource".
 */
export interface DecisionSource {
  kind: "enforced" | "written" | "habit" | "universal";
  lines: number[] | null;
  path: string | null;
}
/**
 * One decision checked against one snapshot.
 *
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "DecisionCheck".
 */
export interface DecisionCheck {
  conformance: number;
  decision_id: string;
  exceptions: number;
  exceptions_per_kloc: number;
  modules_covered: number;
  opportunities: number;
  snapshot_date: string;
  snapshot_sha: string;
  status: "broken" | "slipping" | "spreading" | "holding" | "mostly_holding";
}
/**
 * `decisions.json` in the web bundle.
 *
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "DecisionsFile".
 */
export interface DecisionsFile {
  checks: DecisionCheck[];
  decisions: Decision[];
  schema: "codexray.decisions/1";
}
/**
 * One link, stored once at the finest level. `refs` holds up to 50 evidence records.
 *
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "Edge".
 */
export interface Edge {
  count: number;
  dst: string;
  how: "import-path" | "relative" | "same-folder" | "declared-type" | "history";
  id: string;
  kind: "uses" | "extends" | "calls" | "changes_with";
  refs: Evidence[];
  src: string;
}
/**
 * Proof for one fact. A fact that cannot fill this in is not stored.
 *
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "Evidence".
 */
export interface Evidence {
  blob_sha: string | null;
  commits: string[];
  end_line: number | null;
  id: string;
  kind: "lines" | "commits";
  path: string | null;
  repo: string;
  role: string;
  snapshot_sha: string;
  start_line: number | null;
}
/**
 * One root cause. The ID holds the repo, type and sorted targets, and no commit.
 *
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "Finding".
 */
export interface Finding {
  caveats: string[];
  decision_id: string | null;
  evidence: Evidence[];
  facts: Fact[];
  id: string;
  judgement: Judgement | null;
  link_quality: LinkQuality | null;
  origin: Origin;
  priority: Priority;
  run: FindingRun;
  schema: "codexray.finding/1";
  simulation: Simulation | null;
  targets: Target[];
  title: string;
  trend: Trend;
  type:
    | "broken_rule"
    | "cheap_loop"
    | "foundation_on_features"
    | "shaky_foundation"
    | "hidden_partners"
    | "overloaded_class"
    | "large_complex_changed";
}
/**
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "Fact".
 */
export interface Fact {
  key: string;
  source: string;
  unit: string | null;
  value: number | string | boolean;
}
/**
 * Job B's answer for one finding, after the checks in spec.md §8.4.
 *
 * `status` is "ai" when the text passed every check, and "template" when the fixed
 * sentence built from facts is shown instead (labelled "computed summary").
 *
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "Judgement".
 */
export interface Judgement {
  cache_key: string | null;
  citations: Citation[];
  claim: string;
  confidence: "low" | "medium" | "high";
  facts_used: string[];
  finding_id: string;
  fix: Fix;
  model: string | null;
  prompt_version: string | null;
  status: "ai" | "template";
  verdict:
    | "misplaced_type"
    | "missing_api"
    | "legitimate_wiring"
    | "mixed_concerns"
    | "single_concern"
    | "insufficient_evidence";
  votes: (
    | "misplaced_type"
    | "missing_api"
    | "legitimate_wiring"
    | "mixed_concerns"
    | "single_concern"
    | "insufficient_evidence"
  )[];
}
/**
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "Citation".
 */
export interface Citation {
  end_line: number;
  evidence_id: string;
  start_line: number;
}
/**
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "Fix".
 */
export interface Fix {
  action:
    | "move_symbol"
    | "route_through_api"
    | "invert_dependency"
    | "extract_interface"
    | "split_by_responsibility"
    | "none";
  from: string | null;
  symbol: string | null;
  text: string;
  to: string | null;
}
/**
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "LinkQuality".
 */
export interface LinkQuality {
  how: "import-path" | "relative" | "same-folder" | "declared-type" | "history";
  measured_agreement: number | null;
}
/**
 * Shares of a finding's lines. AI share counts explicit markers only: a lower bound.
 *
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "Origin".
 */
export interface Origin {
  lines_after_2025_03: number;
  lines_ai_marked: number;
  note: string;
}
/**
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "Priority".
 */
export interface Priority {
  A: number;
  P: number;
  R: number;
  S: number;
  ease: number;
  rank: number;
  score: number;
}
/**
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "FindingRun".
 */
export interface FindingRun {
  end_sha: string;
  params_hash: string;
  snapshot_date: string;
  snapshot_sha: string;
}
/**
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "Simulation".
 */
export interface Simulation {
  links_added: number;
  links_removed: number;
  loops_after: number | null;
  loops_before: number | null;
  new_exceptions: string[];
  simulated: boolean;
  target_link_removed: boolean;
}
/**
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "Target".
 */
export interface Target {
  node_id: string;
  role: string;
}
/**
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "Trend".
 */
export interface Trend {
  first_seen: string;
  series: TrendPoint[];
  status: "new_since_2025_03" | "worse" | "better" | "unchanged";
}
/**
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "TrendPoint".
 */
export interface TrendPoint {
  snapshot_date: string;
  value: number;
}
/**
 * `findings.json`: the ranked findings, rank ascending.
 *
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "FindingsFile".
 */
export interface FindingsFile {
  findings: Finding[];
  schema: "codexray.findings/1";
}
/**
 * `manifest.json`. Holds no clock time, so a re-run writes the same bytes.
 *
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "Manifest".
 */
export interface Manifest {
  coverage: {
    [k: string]: unknown;
  };
  end_sha: string;
  limits: string[];
  params_hash: string;
  repo: string;
  repo_id: string;
  repo_url: string;
  schema: "codexray.manifest/1";
  settings: {
    [k: string]: unknown;
  };
  tool_versions: {
    [k: string]: string;
  };
}
/**
 * `map.json` in the web bundle: one snapshot's map at the level the grid draws.
 *
 * `module_order` is the users-to-foundations order of spec.md §9.5.
 *
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "MapFile".
 */
export interface MapFile {
  edges: Edge[];
  module_order: string[];
  nodes: Node[];
  schema: "codexray.map/1";
  snapshot_sha: string;
}
/**
 * One thing on the map. IDs are stable across snapshot dates.
 *
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "Node".
 */
export interface Node {
  end_line: number | null;
  id: string;
  kind: "production" | "test" | "generated";
  level: "repo" | "area" | "module" | "folder" | "file" | "class" | "function";
  loc: number;
  parent_id: string | null;
  path: string;
  start_line: number | null;
}
/**
 * One AI call in `usage.json`. Token usage per analysis is part of the submission.
 *
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "UsageEntry".
 */
export interface UsageEntry {
  cache_key: string;
  cached_input_tokens: number;
  cost_usd: number;
  input_tokens: number;
  job: "A" | "B" | "C";
  model: string;
  output_tokens: number;
  served_from_cache: boolean;
  subject: string;
}
/**
 * This interface was referenced by `CodeXrayContracts`'s JSON-Schema
 * via the `definition` "UsageFile".
 */
export interface UsageFile {
  calls: UsageEntry[];
  schema: "codexray.usage/1";
}
