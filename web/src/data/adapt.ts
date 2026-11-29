// Turns one loaded bundle into the shape the screens read (`cx/types.ts`). Pure and
// deterministic: the same bundle always gives the same result. It only renames, groups and
// looks up stored values; it never detects, counts or ranks anything of its own, and a
// value the bundle does not hold comes out as null.
import type * as C from "../contracts/generated";
import { applyCellChanges, cellKey, matrixOf, moduleFinder, shortNames } from "../cx/grid";
import { fmt, statusCounts } from "../cx/meta";
import type {
  Batch,
  CellLinks,
  Decision,
  DecisionPoint,
  Evidence,
  FileSize,
  Finding,
  Judgement,
  ModuleInfo,
  RepoBundle,
  SeriesPoint,
  Simulation,
  SimulationKind,
  SourceKind,
  Status,
  StructuralEvent,
  WrittenDecision,
  Yardstick,
} from "../cx/types";
import { type Bundle, sponsorDate } from "./bundle";

/** Findings shown as "fix first"; the pipeline's post-processing already shaped this list. */
const TOP = 10;

// Stored yardstick names (spec.md §9.5), as written by the pipeline.
const YARDSTICK = {
  againstGrain: "against_grain_links",
  againstGrainShare: "against_grain_share",
  twoWayPairs: "two_way_module_pairs",
  perKloc: "exceptions_per_kloc",
  crossModule: "cross_module_links",
} as const;

/** Fix actions whose simulation takes the link away by assumption (spec.md §8.5). */
const LINK_REMOVING: ReadonlySet<string> = new Set([
  "route_through_api",
  "invert_dependency",
  "extract_interface",
]);

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const plural = (n: number, one: string, many: string): string =>
  `${fmt(n)} ${n === 1 ? one : many}`;

// Only changes the grammar of template text: "1 link(s)" -> "1 link", "3 link(s)" -> "3 links".
const settlePlurals = (text: string): string =>
  text.replace(/\b(\d[\d,]*)(\s+)([A-Za-z]+)\(s\)/g, (_, n: string, gap: string, word: string) =>
    n === "1" ? `${n}${gap}${word}` : `${n}${gap}${word}s`,
  );

function evidenceOf(e: C.Evidence): Evidence {
  return {
    id: e.id,
    kind: e.kind,
    blobSha: e.blob_sha,
    path: e.path,
    startLine: e.start_line,
    endLine: e.end_line,
    role: e.role,
    commits: [...e.commits],
    snapshotSha: e.snapshot_sha,
  };
}

function sourceKindOf(kind: C.DecisionSource["kind"]): SourceKind {
  return kind === "habit" ? "measured" : kind;
}

function linesOf(lines: number[] | null): [number, number] | null {
  if (!lines || lines.length === 0) return null;
  const start = lines[0]!;
  return [start, lines.length > 1 ? lines[1]! : start];
}

function seriesOf(points: readonly C.TrendPoint[]): SeriesPoint[] {
  return points
    .map((p) => ({ date: p.snapshot_date, value: p.value }))
    .sort((a, b) => byText(a.date, b.date));
}

function endDateOf(index: C.BundleIndex): string | null {
  return index.snapshots.find((s) => s.role === "end")?.date ?? null;
}

/**
 * Each checkable decision with its check at the end snapshot. A decision without a shape,
 * or without a check at the end commit, is not counted.
 */
function endChecks(
  index: C.BundleIndex,
  file: C.DecisionsFile,
): { decision: C.Decision; check: C.DecisionCheck | null }[] {
  const atEnd = new Map<string, C.DecisionCheck>();
  for (const check of file.checks) {
    if (check.snapshot_sha === index.end_sha) atEnd.set(check.decision_id, check);
  }
  return file.decisions
    .filter((decision) => decision.shape !== null)
    .map((decision) => ({ decision, check: atEnd.get(decision.id) ?? null }));
}

/** Decisions by status at the end snapshot, from `index.json` and `decisions.json` alone. */
export function decisionStatusCounts(
  index: C.BundleIndex,
  file: C.DecisionsFile,
): Record<Status, number> {
  const checked = endChecks(index, file).flatMap(({ check }) => (check ? [check] : []));
  return statusCounts(checked);
}

// A short, URL-safe hash of a finding id: two 32-bit FNV-1a passes with different seeds.
function fnv1a(text: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function slugBase(id: string): string {
  const a = fnv1a(id, 0x811c9dc5).toString(16).padStart(8, "0");
  const b = fnv1a(id, 0x2b0d1a3f).toString(16).padStart(8, "0");
  return `${a}${b.slice(0, 2)}`;
}

/**
 * One slug per finding id. Ids are taken in sorted order, so when two ids share a hash the
 * later one gets "-2" (then "-3"), the same on every run.
 */
export function findingSlugs(ids: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  for (const id of [...new Set(ids)].sort(byText)) {
    const base = slugBase(id);
    let slug = base;
    for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
    taken.add(slug);
    out.set(id, slug);
  }
  return out;
}

function simulationKind(
  simulation: C.Simulation | null,
  action: string | undefined,
): SimulationKind {
  if (!simulation?.simulated) return "not-simulated";
  if (simulation.links_removed === 0 && simulation.links_added === 0) return "nothing-changed";
  if (action && LINK_REMOVING.has(action)) return "effect-if-removed";
  if (!simulation.target_link_removed) return "link-remains";
  if (simulation.new_exceptions.length > 0) return "adds-exceptions";
  return "checked";
}

function judgementOf(j: C.Judgement | null, evidence: readonly C.Evidence[]): Judgement | null {
  if (!j || j.status !== "ai") return null;
  const agree = j.votes.filter((v) => v === j.verdict).length;
  const cite = j.citations[0];
  const cited = cite ? evidence.find((e) => e.id === cite.evidence_id) : undefined;
  return {
    verdict: j.verdict,
    confidence: j.confidence,
    claim: j.claim,
    fixText: j.fix.text,
    action: j.fix.action,
    symbol: j.fix.symbol,
    from: j.fix.from,
    to: j.fix.to,
    votes: j.votes.length ? `${agree} of ${j.votes.length}` : "",
    voteList: [...j.votes],
    // An "ai" judgement is stored only after every citation passed spec.md §8.4.
    citations: j.citations.length,
    citationsChecked: j.citations.length,
    firstCite:
      cite && cited?.path
        ? { path: cited.path, startLine: cite.start_line, endLine: cite.end_line }
        : null,
    model: j.model,
  };
}

/**
 * True when every change names two modules of the grid and its `before` count is the
 * grid's count for that cell, so its `after` count can be drawn on the same grid.
 */
function onGrid(
  changes: readonly C.CellChange[],
  matrix: readonly number[][],
  orderIndex: ReadonlyMap<string, number>,
): boolean {
  return changes.every((c) => {
    const i = orderIndex.get(c.src);
    const j = orderIndex.get(c.dst);
    return i !== undefined && j !== undefined && matrix[i]![j] === c.before;
  });
}

function simulationOf(
  s: C.Simulation | null,
  action: string | undefined,
  drawable: (changes: readonly C.CellChange[]) => boolean,
): Simulation | null {
  if (!s) return null;
  return {
    simulated: s.simulated,
    targetLinkRemoved: s.target_link_removed,
    loopsBefore: s.loops_before,
    loopsAfter: s.loops_after,
    linksRemoved: s.links_removed,
    linksAdded: s.links_added,
    newExceptions: [...s.new_exceptions],
    cellChanges: s.cell_changes.map((c) => ({ ...c })),
    onGrid: drawable(s.cell_changes),
    kind: simulationKind(s, action),
  };
}

function formatArgs(args: Record<string, unknown>): { key: string; values: string[] }[] {
  return Object.entries(args).map(([key, value]) => ({
    key,
    values: (Array.isArray(value) ? value : [value]).map((v) =>
      typeof v === "string" ? v : JSON.stringify(v),
    ),
  }));
}

function healthySentence(d: Decision, date: string): string {
  const head =
    `${plural(d.exceptions, "exception", "exceptions")} in ` +
    `${plural(d.opportunities, "link", "links")} the rule applies to, at ${date}.`;
  if (!d.source.path) return head;
  const lines = d.source.lines
    ? d.source.lines[0] === d.source.lines[1]
      ? `, line ${d.source.lines[0]}`
      : `, lines ${d.source.lines[0]} to ${d.source.lines[1]}`
    : "";
  return `${head} Source: ${d.source.path}${lines}.`;
}

/** The languages the run read, as stored in the coverage rows, once each, sorted. */
export function languagesOf(report: C.ReportFile): string[] {
  return [...new Set(report.coverage.map((c) => c.language))].sort(byText);
}

/** Every stored yardstick series, by stored name, oldest point first. */
function yardstickSeriesOf(ba: C.BeforeAfterFile): Record<string, SeriesPoint[]> {
  const out: Record<string, SeriesPoint[]> = {};
  for (const y of [...ba.yardsticks].sort((a, b) => byText(a.name, b.name))) {
    out[y.name] = seriesOf(y.series);
  }
  return out;
}

/** One yardstick: the stored value now, and the stored series value at the before date. */
function yardstickFrom(
  report: C.ReportFile,
  ba: C.BeforeAfterFile,
  allSeries: Record<string, SeriesPoint[]>,
  name: string,
): Yardstick {
  const stored = report.yardsticks.find((y) => y.name === name);
  const series = allSeries[name] ?? [];
  return {
    name,
    unit: stored?.unit ?? null,
    now: stored?.value ?? null,
    before: series.find((p) => p.date === ba.before.date)?.value ?? null,
    series,
  };
}

/** The against-the-grain share yardstick, from `report.json` and `before_after.json` alone. */
export function againstGrainShareOf(report: C.ReportFile, ba: C.BeforeAfterFile): Yardstick {
  return yardstickFrom(report, ba, yardstickSeriesOf(ba), YARDSTICK.againstGrainShare);
}

/** The rank-1 finding, with the same slug the full adapter gives it; null with no findings. */
export function fixFirstOf(
  file: C.FindingsFile,
): { rank: number; title: string; slug: string } | null {
  const top = file.findings.find((f) => f.priority.rank === 1);
  if (!top) return null;
  const slug = findingSlugs(file.findings.map((f) => f.id)).get(top.id)!;
  return { rank: top.priority.rank, title: settlePlurals(top.title), slug };
}

export function adaptBundle(bundle: Bundle): RepoBundle {
  const { index, map, beforeAfter: ba, report, decisions: decisionsFile } = bundle;
  const order = ba.module_order;
  const orderIndex = new Map(order.map((id, i) => [id, i]));
  const moduleOf = moduleFinder(map.nodes);
  const names = shortNames(order);
  const nodeById = new Map(map.nodes.map((n) => [n.id, n]));
  const stats = new Map(map.stats.map((s) => [s.node_id, s]));
  const descriptions = new Map(map.descriptions.map((d) => [d.node_id, d]));
  const snapshotDate = endDateOf(index) ?? ba.after.date;

  // Modules, in the one grid order shared by every date (spec.md §10.4).
  const modules: ModuleInfo[] = order.map((id, i) => {
    const node = nodeById.get(id);
    const stat = stats.get(id);
    const description = descriptions.get(id);
    const linksIn = stat?.links_in ?? null;
    const linksOut = stat?.links_out ?? null;
    const links = (linksIn ?? 0) + (linksOut ?? 0);
    return {
      index: i,
      id,
      path: node?.path ?? id.slice(id.indexOf(":") + 1),
      name: names.get(id) ?? id,
      presentAtEnd: node !== undefined,
      kind: node?.kind ?? null,
      loc: stat?.loc ?? null,
      files: stat?.files ?? null,
      linksIn,
      linksOut,
      instability: linksIn !== null && linksOut !== null && links > 0 ? linksOut / links : null,
      changes12m: stat?.changes_12m ?? null,
      postMarchShare: stat?.share_after_2025_03 ?? null,
      aiMarkedShare: null,
      description: description ? { text: description.text, source: description.source } : null,
    };
  });

  // The grid. Counts come from before_after cells, which equal the end map's module edges.
  const matrix = matrixOf(
    order,
    ba.cells.map((c) => ({ src: c.src, dst: c.dst, count: c.after })),
  );
  const matrixBefore = matrixOf(
    order,
    ba.cells.map((c) => ({ src: c.src, dst: c.dst, count: c.before })),
  );
  const drawable = (changes: readonly C.CellChange[]) => onGrid(changes, matrix, orderIndex);
  const batchFile = report.batch_simulation;
  const batchOnGrid = batchFile ? drawable(batchFile.cell_changes) : false;
  const matrixFixed =
    batchFile && batchOnGrid ? applyCellChanges(matrix, order, batchFile.cell_changes) : null;

  const cellLinks: Record<string, CellLinks> = {};
  const moduleEdges = map.edges
    .filter((e) => e.src !== e.dst && orderIndex.has(e.src) && orderIndex.has(e.dst))
    .sort((a, b) => byText(cellKey(a.src, a.dst), cellKey(b.src, b.dst)));
  for (const e of moduleEdges) {
    cellLinks[cellKey(e.src, e.dst)] = {
      src: e.src,
      dst: e.dst,
      count: e.count,
      how: e.how,
      kind: e.kind,
      refs: e.refs.map(evidenceOf),
    };
  }

  // Findings, in the pipeline's rank order; never re-sorted here.
  const allFindings = bundle.findings.findings;
  const slugs = findingSlugs(allFindings.map((f) => f.id));
  const position = new Map(allFindings.map((f, i) => [f.id, i]));
  const layouts = new Map(bundle.layouts.layouts.map((l) => [l.finding_id, l.positions]));
  const byTarget = new Map<string, string[]>();
  for (const f of allFindings) {
    for (const t of f.targets) {
      const list = byTarget.get(t.node_id) ?? [];
      if (!list.includes(f.id)) list.push(f.id);
      byTarget.set(t.node_id, list);
    }
  }
  const gridPlace = (id: string): number => orderIndex.get(id) ?? Number.MAX_SAFE_INTEGER;
  const byGrid = (a: string, b: string): number => gridPlace(a) - gridPlace(b) || byText(a, b);

  const findingOf = (f: C.Finding): Finding => {
    const targetModules = new Set<string>();
    for (const t of f.targets) {
      const m = moduleOf(t.node_id);
      if (m) targetModules.add(m);
    }
    const cells: [string, string][] = map.edges
      .filter((e) => e.src !== e.dst && targetModules.has(e.src) && targetModules.has(e.dst))
      .map((e): [string, string] => [e.src, e.dst])
      .sort((a, b) => byGrid(a[0], b[0]) || byGrid(a[1], b[1]));
    const related = new Set<string>();
    for (const t of f.targets) {
      for (const id of byTarget.get(t.node_id) ?? []) if (id !== f.id) related.add(id);
    }
    const j = f.judgement;
    return {
      id: f.id,
      slug: slugs.get(f.id)!,
      rank: f.priority.rank,
      type: f.type,
      decisionId: f.decision_id,
      title: settlePlurals(f.title),
      summary: settlePlurals(f.summary),
      targets: f.targets.map((t) => ({
        nodeId: t.node_id,
        role: t.role,
        module: moduleOf(t.node_id),
      })),
      modules: [...targetModules].sort(byGrid),
      facts: f.facts.map((x) => ({ key: x.key, value: x.value, unit: x.unit, source: x.source })),
      evidence: f.evidence.map(evidenceOf),
      priority: {
        S: f.priority.S,
        R: f.priority.R,
        P: f.priority.P,
        A: f.priority.A,
        ease: f.priority.ease,
        score: f.priority.score,
      },
      trend: {
        firstSeen: f.trend.first_seen,
        status: f.trend.status,
        series: seriesOf(f.trend.series),
      },
      origin: {
        linesAfter: f.origin.lines_after_2025_03,
        linesAiMarked: f.origin.lines_ai_marked,
        note: f.origin.note,
      },
      linkQuality: f.link_quality
        ? { how: f.link_quality.how, agreement: f.link_quality.measured_agreement }
        : null,
      judgement: judgementOf(j, f.evidence),
      computedFix: j && j.status === "template" ? { text: j.fix.text, action: j.fix.action } : null,
      // The stored fix action decides the label whatever the AI switch says: the
      // simulation was made for it.
      simulation: simulationOf(f.simulation, j?.fix.action, drawable),
      caveats: [...f.caveats],
      cells,
      related: [...related].sort((a, b) => position.get(a)! - position.get(b)!),
      layout: layouts.get(f.id)?.map((p) => ({ nodeId: p.node_id, x: p.x, y: p.y })) ?? null,
    };
  };
  const adapted = allFindings.map(findingOf);
  const findings = adapted.filter((f) => f.rank >= 1 && f.rank <= TOP);
  const supporting = adapted.filter((f) => !(f.rank >= 1 && f.rank <= TOP));

  // Decisions. Authority is read from the findings that cite the rule (priority.A).
  const authority = new Map<string, number>();
  for (const f of allFindings) {
    if (f.decision_id && !authority.has(f.decision_id)) authority.set(f.decision_id, f.priority.A);
  }
  const checksOf = new Map<string, C.DecisionCheck[]>();
  for (const check of decisionsFile.checks) {
    const list = checksOf.get(check.decision_id) ?? [];
    list.push(check);
    checksOf.set(check.decision_id, list);
  }
  const atEnd = new Map(
    endChecks(index, decisionsFile).map(({ decision, check }) => [decision.id, check]),
  );
  const decisions: Decision[] = [];
  const written: WrittenDecision[] = [];
  for (const d of decisionsFile.decisions) {
    const sourceKind = sourceKindOf(d.source.kind);
    const lines = linesOf(d.source.lines);
    const end = atEnd.get(d.id) ?? null;
    if (d.shape === null || end === null) {
      written.push({
        id: d.id,
        statement: d.statement,
        source: d.source.path ?? sourceKind,
        sourceKind,
        sourcePath: d.source.path,
        lines,
        reason:
          d.shape === null
            ? "Not one of the four checkable shapes, so it is not checked and produces no finding."
            : "In a checkable shape, but there is no check of it at the end snapshot.",
        proposedBy: d.proposed_by,
      });
      continue;
    }
    const argList = formatArgs(d.args);
    const series: DecisionPoint[] = (checksOf.get(d.id) ?? [])
      .map((c) => ({
        date: c.snapshot_date,
        sha: c.snapshot_sha,
        status: c.status,
        conformance: c.conformance,
        perKloc: c.exceptions_per_kloc,
        exceptions: c.exceptions,
        opportunities: c.opportunities,
        modulesCovered: c.modules_covered,
      }))
      .sort((a, b) => byText(a.date, b.date) || byText(a.sha, b.sha));
    decisions.push({
      id: d.id,
      statement: d.statement,
      shape: d.shape,
      args: argList
        .map(({ key, values }) =>
          values.length === 1 ? `${key}=${values[0]}` : `${key}=[${values.join(", ")}]`,
        )
        .join(", "),
      argList,
      source: { kind: sourceKind, path: d.source.path, lines },
      authority: authority.get(d.id) ?? null,
      status: end.status,
      conformance: end.conformance,
      opportunities: end.opportunities,
      exceptions: end.exceptions,
      perKloc: end.exceptions_per_kloc,
      modulesCovered: end.modules_covered,
      proposedBy: d.proposed_by,
      reviewed: d.reviewed,
      series,
      allowed: d.exceptions_allowed.length,
    });
  }
  const healthy = decisions
    .filter((d) => d.status === "holding")
    .map((d) => ({ decisionId: d.id, evidence: healthySentence(d, snapshotDate) }));

  // Yardsticks: the stored values, never recounted from the grid.
  const yardstickSeries = yardstickSeriesOf(ba);
  const yardstick = (name: string): Yardstick => yardstickFrom(report, ba, yardstickSeries, name);

  const batch: Batch | null = batchFile
    ? {
        fixesApplied: batchFile.fixes_applied,
        fixesSkipped: batchFile.fixes_skipped,
        loopsBefore: batchFile.loops_before,
        loopsAfter: batchFile.loops_after,
        linksRemoved: batchFile.links_removed,
        linksAdded: batchFile.links_added,
        newExceptions: [...batchFile.new_exceptions],
        cellChanges: batchFile.cell_changes.map((c) => ({ ...c })),
        onGrid: batchOnGrid,
      }
    : null;

  // Only the layout ids carry their interval, as "layout/<older date>..<newer date>".
  const events: StructuralEvent[] = ba.changes.map((c) => {
    const dates = /^layout\/(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(c.id);
    return {
      id: c.id,
      kind: c.kind,
      title: c.title,
      label: c.label,
      basis: c.basis,
      source: c.source,
      evidence: c.evidence.map(evidenceOf),
      fromDate: dates ? dates[1]! : null,
      date: dates ? dates[2]! : null,
    };
  });

  const hotspots = report.hotspots.map((h) => {
    const module = moduleOf(h.node_id);
    return {
      path: h.path,
      nodeId: h.node_id,
      module,
      moduleName: module ? (names.get(module) ?? null) : null,
      z: h.z,
      recent: h.recent,
      prior: h.prior,
    };
  });

  const productionFiles = map.nodes.filter((n) => n.level === "file" && n.kind === "production");

  // File sizes for the size map: the stored node and its stats, sorted by path.
  const fileSizes: FileSize[] = map.nodes
    .filter((n) => n.level === "file")
    .map((n) => {
      const stat = stats.get(n.id);
      return {
        path: n.path,
        module: moduleOf(n.id) ?? n.parent_id ?? "",
        kind: n.kind,
        loc: n.loc,
        postMarchShare: stat?.share_after_2025_03 ?? null,
        changes12m: stat?.changes_12m ?? null,
      };
    })
    .sort((a, b) => byText(a.path, b.path));
  const short = index.repo.slice(index.repo.lastIndexOf("/") + 1);

  return {
    id: index.repo_id,
    name: index.repo,
    short,
    synthetic: index.synthetic,
    host: index.host_url,
    folder: bundle.folder,
    languages: languagesOf(report),
    endSha: index.end_sha,
    snapshotDate,
    paramsHash: index.params_hash,
    rulesHash: null,
    sponsorDate: sponsorDate(index),
    adoptionDate: ba.adoption_date,
    adoptionEvidence: null,
    beforeDate: ba.before.date,
    afterDate: ba.after.date,
    prodLoc: productionFiles.reduce((sum, n) => sum + n.loc, 0),
    prodFiles: productionFiles.length,
    weights: Object.fromEntries(Object.entries(report.weights).sort(([a], [b]) => byText(a, b))),
    modules,
    matrix,
    matrixBefore,
    matrixFixed,
    cellLinks,
    decisions,
    written,
    findings,
    supporting,
    yardsticks: {
      againstGrain: yardstick(YARDSTICK.againstGrain),
      againstGrainShare: yardstick(YARDSTICK.againstGrainShare),
      twoWayPairs: yardstick(YARDSTICK.twoWayPairs),
      perKloc: yardstick(YARDSTICK.perKloc),
      crossModule: yardstick(YARDSTICK.crossModule),
    },
    yardstickSeries,
    grainSeries: yardstickSeries[YARDSTICK.againstGrainShare] ?? [],
    batch,
    events,
    hotspots,
    linkChanges: null,
    aiRisk: null,
    aiShareSeries: null,
    coverage: report.coverage.map((c) => ({
      language: c.language,
      files: c.files_read,
      unread: c.files_with_unread,
      linked: c.imports_linked_share,
      outside: c.imports_outside_share,
      unexplained: c.imports_unexplained,
      linkAgreement: c.link_agreement,
      fileAgreement: null,
      moduleAgreement: null,
    })),
    silentMiss: null,
    blindSpots: [...report.limits],
    stability: report.stability.map((s) => ({
      test: s.test,
      top5: s.top5_overlap,
      top10: s.top10_overlap,
      rbo: s.rbo,
      note: null,
    })),
    usage: report.usage.map((u) => ({
      job: u.job,
      model: u.model,
      calls: u.calls,
      tokensIn: u.input_tokens,
      tokensOut: u.output_tokens,
      cached: u.cached_calls,
      cachedInputTokens: u.cached_input_tokens,
      cost: u.cost_usd,
    })),
    healthy,
    snapshots: index.snapshots.map((s) => s.date).sort(byText),
    fileSizes: fileSizes.length > 0 ? fileSizes : null,
  };
}
