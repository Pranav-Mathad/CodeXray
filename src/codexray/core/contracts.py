"""The records that cross lane boundaries.

Each class mirrors a record in spec.md; the section is named in its docstring. These
models are the single source for `schemas/codexray.schema.json` and for the web app's
types in `web/src/contracts/generated.ts` (run `make contracts` after any change).

Unknown fields are rejected, so a lane cannot quietly add a field another lane does not
know about.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

FindingType = Literal[
    "broken_rule",
    "cheap_loop",
    "foundation_on_features",
    "shaky_foundation",
    "hidden_partners",
    "overloaded_class",
    "large_complex_changed",
]
DecisionShape = Literal["forbid", "only_via", "direction", "acyclic"]
DecisionStatus = Literal["broken", "slipping", "spreading", "holding", "mostly_holding"]
Verdict = Literal[
    "misplaced_type",
    "missing_api",
    "legitimate_wiring",
    "mixed_concerns",
    "single_concern",
    "insufficient_evidence",
]
FixAction = Literal[
    "move_symbol",
    "route_through_api",
    "invert_dependency",
    "extract_interface",
    "split_by_responsibility",
    "none",
]
NodeLevel = Literal["repo", "area", "module", "folder", "file", "class", "function"]
NodeKind = Literal["production", "test", "generated"]
EdgeKind = Literal["uses", "extends", "calls", "changes_with"]
EdgeHow = Literal["import-path", "relative", "same-folder", "declared-type", "history"]
FactValue = int | float | str | bool


class Record(BaseModel):
    # The pipeline always writes every field, so the schema marks defaulted fields as
    # required and readers of the JSON need no "is it there" checks.
    model_config = ConfigDict(
        extra="forbid", populate_by_name=True, json_schema_serialization_defaults_required=True
    )


# --- Evidence (spec.md §4.4) -------------------------------------------------------


class Evidence(Record):
    """Proof for one fact. A fact that cannot fill this in is not stored."""

    id: str
    repo: str
    snapshot_sha: str
    kind: Literal["lines", "commits"]
    role: str
    path: str | None = None
    start_line: int | None = None
    end_line: int | None = None
    blob_sha: str | None = None
    commits: list[str] = Field(default_factory=list)

    @model_validator(mode="after")
    def _complete(self) -> Evidence:
        if self.kind == "lines":
            missing = [
                name
                for name in ("path", "start_line", "end_line", "blob_sha")
                if getattr(self, name) is None
            ]
            if missing:
                raise ValueError(f"line evidence is missing {', '.join(missing)}")
            if not 1 <= self.start_line <= self.end_line:  # type: ignore[operator]
                raise ValueError("line evidence needs 1 <= start_line <= end_line")
        elif not self.commits:
            raise ValueError("commit evidence needs at least one commit")
        return self


# --- The map (spec.md §7.1) --------------------------------------------------------


class Node(Record):
    """One thing on the map. IDs are stable across snapshot dates."""

    id: str
    parent_id: str | None
    level: NodeLevel
    path: str
    kind: NodeKind
    loc: int
    start_line: int | None = None
    end_line: int | None = None


class Edge(Record):
    """One link, stored once at the finest level. `refs` holds up to 50 evidence records."""

    id: str
    src: str
    dst: str
    kind: EdgeKind
    how: EdgeHow
    count: int
    refs: list[Evidence] = Field(default_factory=list)


class NodeStats(Record):
    """The numbers the size map and table show for one module or file node (spec.md §10.2).

    `share_after_2025_03` is the share of the node's lines that arrived after the sponsor
    date, from 0 to 1.
    """

    node_id: str
    files: int
    loc: int
    links_in: int
    links_out: int
    changes_12m: int
    exceptions: int
    share_after_2025_03: float = Field(ge=0, le=1)


class NodeDescription(Record):
    """A short description of one node: job C's text (spec.md §8.1) or a computed one."""

    node_id: str
    text: str
    source: Literal["ai", "computed"]


class MapFile(Record):
    """`map.json` in the web bundle: one snapshot's map.

    `nodes` holds the repo, module and file levels; `edges` stay module to module, at
    the level the grid draws. `stats` has one entry per module node and per file node.
    `module_order` is the users-to-foundations order of spec.md §9.5.
    """

    schema_: Literal["codexray.map/1"] = Field("codexray.map/1", alias="schema")
    snapshot_sha: str
    nodes: list[Node]
    edges: list[Edge]
    module_order: list[str]
    stats: list[NodeStats]
    descriptions: list[NodeDescription]


# --- Decisions (spec.md §9.1, §9.2) ------------------------------------------------


class DecisionSource(Record):
    kind: Literal["enforced", "written", "habit", "universal"]
    path: str | None = None
    lines: list[int] | None = None


class Decision(Record):
    """A rule the team chose about structure.

    `shape` is None for a decision that is written down but not machine-checkable. Such a
    decision is listed in the report and never produces a finding.
    """

    id: str
    statement: str
    shape: DecisionShape | None
    args: dict[str, Any] = Field(default_factory=dict)
    source: DecisionSource
    scope: dict[str, Any] = Field(default_factory=dict)
    exceptions_allowed: list[Any] = Field(default_factory=list)
    proposed_by: Literal["ai", "computed", "hand"]
    reviewed: bool


class DecisionCheck(Record):
    """One decision checked against one snapshot."""

    decision_id: str
    snapshot_sha: str
    snapshot_date: str
    opportunities: int
    exceptions: int
    conformance: float
    exceptions_per_kloc: float
    modules_covered: int
    status: DecisionStatus


class DecisionsFile(Record):
    """`decisions.json` in the web bundle."""

    schema_: Literal["codexray.decisions/1"] = Field("codexray.decisions/1", alias="schema")
    decisions: list[Decision]
    checks: list[DecisionCheck]


# --- AI job B output (spec.md §8.3) and fix simulation (§8.5) ----------------------


class Citation(Record):
    evidence_id: str
    start_line: int
    end_line: int


class Fix(Record):
    text: str
    action: FixAction
    symbol: str | None = None
    from_: str | None = Field(None, alias="from")
    to: str | None = None


class Judgement(Record):
    """Job B's answer for one finding, after the checks in spec.md §8.4.

    `status` is "ai" when the text passed every check, and "template" when the fixed
    sentence built from facts is shown instead (labelled "computed summary").
    """

    finding_id: str
    verdict: Verdict
    confidence: Literal["low", "medium", "high"]
    claim: str
    facts_used: list[str]
    citations: list[Citation]
    fix: Fix
    status: Literal["ai", "template"]
    model: str | None = None
    prompt_version: str | None = None
    cache_key: str | None = None
    votes: list[Verdict] = Field(default_factory=list)


class CellChange(Record):
    """One grid cell, module `src` using module `dst`, counted in links before and after."""

    src: str
    dst: str
    before: int
    after: int


class Simulation(Record):
    """A fix applied to a copy of the map (spec.md §8.5). `cell_changes` lists the grid
    cells whose link count the fix changes."""

    simulated: bool
    target_link_removed: bool = False
    loops_before: int | None = None
    loops_after: int | None = None
    links_removed: int = 0
    links_added: int = 0
    new_exceptions: list[str] = Field(default_factory=list)
    cell_changes: list[CellChange] = Field(default_factory=list)


class BatchSimulation(Record):
    """`simulation_batch.json`: every cheap-loop fix applied together, in finding-id order."""

    type: Literal["cheap_loop"] = "cheap_loop"
    fixes_applied: int
    fixes_skipped: int
    loops_before: int
    loops_after: int
    links_removed: int
    links_added: int
    new_exceptions: list[str] = Field(default_factory=list)
    cell_changes: list[CellChange] = Field(default_factory=list)


# --- The finding record (spec.md §11.2) --------------------------------------------


class FindingRun(Record):
    end_sha: str
    snapshot_sha: str
    snapshot_date: str
    params_hash: str


class Target(Record):
    node_id: str
    role: str


class Fact(Record):
    key: str
    value: FactValue
    unit: str | None = None
    source: str


class Priority(Record):
    S: float
    R: float
    P: float
    A: float
    ease: float
    score: float
    rank: int


class TrendPoint(Record):
    snapshot_date: str
    value: float


class Trend(Record):
    first_seen: str
    status: Literal["new_since_2025_03", "worse", "better", "unchanged"]
    series: list[TrendPoint]


class Origin(Record):
    """Shares of a finding's lines. AI share counts explicit markers only: a lower bound."""

    lines_after_2025_03: float
    lines_ai_marked: float
    note: str


class LinkQuality(Record):
    how: EdgeHow
    measured_agreement: float | None = None


class Finding(Record):
    """One root cause. The ID holds the repo, type and sorted targets, and no commit.

    `summary` is the fixed sentence built only from facts (spec.md §8.7). It is always
    present, so the report is complete with zero AI calls.
    """

    schema_: Literal["codexray.finding/1"] = Field("codexray.finding/1", alias="schema")
    id: str
    run: FindingRun
    type: FindingType
    decision_id: str | None = None
    title: str
    summary: str
    targets: list[Target]
    facts: list[Fact]
    evidence: list[Evidence]
    priority: Priority
    trend: Trend
    origin: Origin
    link_quality: LinkQuality | None = None
    judgement: Judgement | None = None
    simulation: Simulation | None = None
    caveats: list[str] = Field(default_factory=list)

    @model_validator(mode="after")
    def _has_evidence(self) -> Finding:
        if not self.evidence:
            raise ValueError("a finding needs at least one evidence record")
        return self


class FindingsFile(Record):
    """`findings.json`: the ranked findings, rank ascending."""

    schema_: Literal["codexray.findings/1"] = Field("codexray.findings/1", alias="schema")
    findings: list[Finding]


# --- Run records (spec.md §4.3) ----------------------------------------------------


class Manifest(Record):
    """`manifest.json`. Holds no clock time, so a re-run writes the same bytes.

    `params_hash` names the run folder and does not cover the rules file. `rules_hash` is
    the hash of the reviewed rules file, for the cache key of anything that depends on
    rules; it is None until rules have been reviewed (spec.md §4.3).
    """

    schema_: Literal["codexray.manifest/1"] = Field("codexray.manifest/1", alias="schema")
    repo_id: str
    repo: str
    repo_url: str
    end_sha: str
    params_hash: str
    rules_hash: str | None = None
    tool_versions: dict[str, str]
    settings: dict[str, Any]
    coverage: dict[str, Any] = Field(default_factory=dict)
    limits: list[str] = Field(default_factory=list)


class UsageEntry(Record):
    """One AI call in `usage.json`. Token usage per analysis is part of the submission."""

    job: Literal["A", "B", "C"]
    model: str
    subject: str
    cache_key: str
    served_from_cache: bool
    input_tokens: int
    output_tokens: int
    cached_input_tokens: int
    cost_usd: float


class UsageFile(Record):
    schema_: Literal["codexray.usage/1"] = Field("codexray.usage/1", alias="schema")
    calls: list[UsageEntry]


# --- Web bundle (spec.md §10.1) ----------------------------------------------------


class SnapshotRef(Record):
    date: str
    sha: str
    role: Literal["quarter", "sponsor_date", "end"]


class Position(Record):
    node_id: str
    x: float
    y: float


class CloseUpLayout(Record):
    """Box positions for one finding's close-up, computed when the bundle is built."""

    finding_id: str
    positions: list[Position]


class LayoutsFile(Record):
    """`layouts.json`: stored positions, so the picture is identical on every run (§10.4)."""

    schema_: Literal["codexray.layouts/1"] = Field("codexray.layouts/1", alias="schema")
    layouts: list[CloseUpLayout]


class CodeFile(Record):
    """`code/<blob_sha>.json`: the text of one cited file, for the code pane (§10.2).

    `language` is None when no grammar is known for the file.
    """

    schema_: Literal["codexray.code/1"] = Field("codexray.code/1", alias="schema")
    blob_sha: str
    path: str
    language: str | None
    text: str


class StructuralChange(Record):
    """One structural change between the two compared dates, labelled with its basis
    (spec.md §12.3). A change without a basis is "no_stated_intent", never "unplanned"."""

    id: str
    title: str
    kind: Literal["restructuring", "link_added", "link_removed", "module_added", "module_removed"]
    label: Literal["planned", "no_stated_intent"]
    basis: (
        Literal["same_code_old_layout", "restructuring_commit", "decision_document", "pr_goal"]
        | None
    )
    source: Literal["ai", "computed"]
    evidence: list[Evidence]


class YardstickSeries(Record):
    """One project yardstick (spec.md §9.5) at every snapshot date."""

    name: str
    series: list[TrendPoint]


class BeforeAfterFile(Record):
    """`before_after.json`: the before-and-after screen (spec.md §10.2, §12).

    `cells` holds every module pair with links at either date, both counts on the same
    `module_order`, so switching dates only changes colours.
    """

    schema_: Literal["codexray.before_after/1"] = Field("codexray.before_after/1", alias="schema")
    before: SnapshotRef
    after: SnapshotRef
    adoption_date: str | None
    module_order: list[str]
    cells: list[CellChange]
    changes: list[StructuralChange]
    yardsticks: list[YardstickSeries]


class Yardstick(Record):
    """One project yardstick at the end snapshot, shown without a grade (spec.md §9.5)."""

    name: str
    value: float
    unit: str


class CoverageRow(Record):
    """What was read and linked for one language (spec.md §11.4 item 6)."""

    language: str
    files_read: int
    files_with_unread: int
    imports_linked_share: float
    imports_outside_share: float
    imports_unexplained: int
    link_agreement: float | None


class StabilityRow(Record):
    """One row of the stability table (spec.md §11.3)."""

    test: str
    top5_overlap: float
    top10_overlap: float
    rbo: float


class UsageRow(Record):
    """AI usage summed per job and model, for the usage ledger (spec.md §11.4 item 7)."""

    job: Literal["A", "B", "C"]
    model: str
    calls: int
    cached_calls: int
    input_tokens: int
    output_tokens: int
    cached_input_tokens: int
    cost_usd: float


class Hotspot(Record):
    """An emerging hotspot (spec.md §12.2): z = (recent - prior) / sqrt(prior + 1)."""

    node_id: str
    path: str
    recent: int
    prior: float
    z: float


class ReportFile(Record):
    """`report.json`: the report screen's numbers that are not findings or decisions."""

    schema_: Literal["codexray.report/1"] = Field("codexray.report/1", alias="schema")
    yardsticks: list[Yardstick]
    weights: dict[str, float]
    batch_simulation: BatchSimulation | None
    coverage: list[CoverageRow]
    limits: list[str]
    stability: list[StabilityRow]
    usage: list[UsageRow]
    hotspots: list[Hotspot]


BUNDLE_FILE_KEYS: tuple[str, ...] = (
    "findings",
    "decisions",
    "map",
    "layouts",
    "before_after",
    "report",
)


class BundleIndex(Record):
    """`index.json` of one repo's web bundle. Draft v1, owned jointly by report and web.

    `host_url` is None for a private repository; the app then offers only the
    "open in editor" link (spec.md §4.4). `files` maps each key in `BUNDLE_FILE_KEYS`
    to a path inside the bundle folder. Cited code is not listed: it is always at
    `code/<blob_sha>.json`.
    """

    schema_: Literal["codexray.bundle/1"] = Field("codexray.bundle/1", alias="schema")
    repo_id: str
    repo: str
    host_url: str | None
    end_sha: str
    params_hash: str
    synthetic: bool = False
    snapshots: list[SnapshotRef]
    files: dict[str, str]

    @model_validator(mode="after")
    def _lists_every_file(self) -> BundleIndex:
        if sorted(self.files) != sorted(BUNDLE_FILE_KEYS):
            raise ValueError(f"files must have exactly the keys {', '.join(BUNDLE_FILE_KEYS)}")
        return self


class BundleListEntry(Record):
    repo_id: str
    label: str
    path: str


class BundleList(Record):
    """`bundles/index.json`: which repo bundles the web app can open."""

    schema_: Literal["codexray.bundles/1"] = Field("codexray.bundles/1", alias="schema")
    bundles: list[BundleListEntry]


CONTRACT_MODELS: tuple[type[Record], ...] = (
    Evidence,
    Node,
    Edge,
    NodeStats,
    NodeDescription,
    MapFile,
    Decision,
    DecisionCheck,
    DecisionsFile,
    Judgement,
    CellChange,
    Simulation,
    BatchSimulation,
    Finding,
    FindingsFile,
    Manifest,
    UsageEntry,
    UsageFile,
    Position,
    CloseUpLayout,
    LayoutsFile,
    CodeFile,
    StructuralChange,
    YardstickSeries,
    BeforeAfterFile,
    Yardstick,
    CoverageRow,
    StabilityRow,
    UsageRow,
    Hotspot,
    ReportFile,
    BundleIndex,
    BundleList,
)


def json_schema() -> dict[str, Any]:
    """One schema document holding every contract model under `$defs`."""
    from pydantic.json_schema import models_json_schema

    _, definitions = models_json_schema(
        [(model, "serialization") for model in CONTRACT_MODELS],
        ref_template="#/$defs/{model}",
    )
    # Per-field titles add nothing and make generated types noisy; keep only model titles.
    for definition in definitions["$defs"].values():
        for field in definition.get("properties", {}).values():
            field.pop("title", None)
    names = sorted(model.__name__ for model in CONTRACT_MODELS)
    return {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "title": "CodeXrayContracts",
        "description": "Generated from src/codexray/core/contracts.py. Do not edit by hand.",
        "type": "object",
        "additionalProperties": False,
        "properties": {name: {"$ref": f"#/$defs/{name}"} for name in names},
        "$defs": definitions["$defs"],
    }


def to_plain(record: Record) -> dict[str, Any]:
    """A record as plain data, using the spec's field names (`schema`, `from`)."""
    return record.model_dump(mode="json", by_alias=True)
