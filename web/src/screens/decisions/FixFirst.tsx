import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Badge } from "../../components/Badge";
import { formatDate, formatSponsorDate } from "../../components/Shell";
import type { Decision, Finding, Fix, Simulation } from "../../contracts/generated";
import { viewLink } from "../../data/view";
import {
  ACTION_LABEL,
  TYPE_LABEL,
  VERDICT_LABEL,
  evidenceLocation,
  factLabel,
  num,
  originMeasured,
  percent,
  trendLabel,
} from "./words";

interface Props {
  findings: Finding[];
  decisions: Decision[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  repoId: string;
  /** The reader switched AI text off: show the computed summary everywhere. */
  aiOff: boolean;
  /** The sponsor date from the bundle (ISO), or null when it has none. */
  sponsor: string | null;
}

/** How many findings the list shows before "show all" (spec.md §11.1: the top 10). */
export const TOP = 10;

/** The code pane's address for a finding's first cited lines, if it has any. */
export function firstAt(finding: Finding): string | undefined {
  const e = finding.evidence.find(
    (x) => x.kind === "lines" && x.blob_sha && x.start_line !== null && x.end_line !== null,
  );
  return e ? `${e.blob_sha}:${e.start_line}-${e.end_line}` : undefined;
}

export function FixFirst({
  findings,
  decisions,
  selectedId,
  onSelect,
  repoId,
  aiOff,
  sponsor,
}: Props) {
  const selectedRank = findings.findIndex((f) => f.id === selectedId);
  const [showAll, setShowAll] = useState(selectedRank >= TOP);
  const shown = showAll ? findings : findings.slice(0, TOP);
  const listRef = useRef<HTMLOListElement>(null);
  const statementOf = new Map(decisions.map((d) => [d.id, d.statement]));

  // A permanent link opens with its finding in view.
  useEffect(() => {
    if (!selectedId) return;
    const row = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-finding]") ?? [])].find(
      (element) => element.dataset.finding === selectedId,
    );
    row?.scrollIntoView?.({ block: "center" });
    // Only on first render: later selections happen where the user already is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const rows = [
      ...(listRef.current?.querySelectorAll<HTMLButtonElement>("[data-finding]") ?? []),
    ];
    const at = rows.indexOf(event.currentTarget);
    const to =
      event.key === "ArrowDown"
        ? at + 1
        : event.key === "ArrowUp"
          ? at - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? rows.length - 1
              : null;
    if (to === null || to < 0 || to >= rows.length) return;
    event.preventDefault();
    rows[to]!.focus();
  };

  if (findings.length === 0) {
    return (
      <div className="empty">
        <h3>Nothing to fix here</h3>
        <p>No finding passed its gate at this snapshot.</p>
      </div>
    );
  }

  return (
    <div className="table-scroll">
      <div className="fix fix--head" aria-hidden="true">
        <span>Rank</span>
        <span>Exception</span>
        <span>Verdict</span>
        <span>Fix</span>
        <span className="num">Priority</span>
        <span />
      </div>
      <ol className="fix-list" ref={listRef} aria-label="Findings to fix first, in rank order">
        {shown.map((finding) => {
          const open = finding.id === selectedId;
          const detailId = `finding-${finding.priority.rank}`;
          return (
            <li key={finding.id} className={open ? "is-open" : undefined}>
              <button
                type="button"
                className="fix fix--row"
                data-finding={finding.id}
                aria-expanded={open}
                aria-controls={detailId}
                onClick={() => onSelect(open ? null : finding.id)}
                onKeyDown={onKeyDown}
              >
                <span className="fix__rank">{finding.priority.rank}</span>
                <span className="fix__main">
                  <span className="fix__title">{finding.title}</span>
                  <span className="fix__meta">
                    <span className="tag">{TYPE_LABEL[finding.type]}</span>
                    {finding.decision_id && (
                      <span className="muted">{statementOf.get(finding.decision_id)}</span>
                    )}
                  </span>
                </span>
                <span className="fix__verdict">
                  {!aiOff && finding.judgement?.status === "ai" ? (
                    <>
                      <Badge origin="ai" />
                      {VERDICT_LABEL[finding.judgement.verdict]}
                    </>
                  ) : (
                    <>
                      <Badge origin="computed" />
                      Summary from facts
                    </>
                  )}
                </span>
                <span className="fix__sim">{simulationShort(finding)}</span>
                <span className="num fix__score">{finding.priority.score.toFixed(2)}</span>
                <svg className="chevron" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="m9 18 6-6-6-6" />
                </svg>
              </button>
              {open && (
                <FindingDetail
                  id={detailId}
                  finding={finding}
                  decision={finding.decision_id ? statementOf.get(finding.decision_id) : undefined}
                  repoId={repoId}
                  aiOff={aiOff}
                  sponsor={sponsor}
                />
              )}
            </li>
          );
        })}
      </ol>
      {findings.length > TOP && (
        <p className="fix-more">
          <span className="muted small">
            {showAll ? `All ${findings.length} shown` : `${TOP} of ${findings.length} shown`}
          </span>
          <button type="button" className="text-link small" onClick={() => setShowAll(!showAll)}>
            {showAll ? `Show the top ${TOP}` : `Show all ${findings.length}`}
          </button>
        </p>
      )}
    </div>
  );
}

/**
 * Fix actions the simulation applies by taking every link between the two modules away,
 * so the link is gone by assumption, not by a test. The pipeline's list is
 * `LINK_REMOVING` in `src/codexray/judge/jobs.py`.
 */
const LINK_REMOVING: ReadonlySet<Fix["action"]> = new Set([
  "route_through_api",
  "invert_dependency",
  "extract_interface",
]);

/**
 * What a finding's stored simulation can be said to show, decided in one place for the
 * list, the detail and the grid panel.
 * - `not-simulated`: no simulation was run.
 * - `nothing-changed`: a simulation ran but no link was removed or added.
 * - `effect-if-removed`: the fix removes the link by assumption, so this is not a check.
 * - `link-remains`, `adds-exceptions`, `checked`: a real change to the map was simulated.
 */
export type SimulationKind =
  | "not-simulated"
  | "nothing-changed"
  | "effect-if-removed"
  | "link-remains"
  | "adds-exceptions"
  | "checked";

/** The stored fix action is used whatever the AI switch says: the simulation was made for it. */
export function simulationKind(finding: Finding | undefined): SimulationKind {
  const simulation = finding?.simulation;
  if (!simulation?.simulated) return "not-simulated";
  if (simulation.links_removed === 0 && simulation.links_added === 0) return "nothing-changed";
  const action = finding?.judgement?.fix.action;
  if (action && LINK_REMOVING.has(action)) return "effect-if-removed";
  if (simulation.target_link_removed === false) return "link-remains";
  if (simulation.new_exceptions.length > 0) return "adds-exceptions";
  return "checked";
}

/** Shown where a simulation ran but nothing on the map changed. */
export const NOTHING_CHANGED_TEXT = "Not simulated. Nothing on the map changed for this fix.";

/** Shown where no simulation ran. */
export const NOT_SIMULATED_TEXT =
  "Not simulated. Only moves and single-link removals are tried on the map.";

function simulationShort(finding: Finding): string {
  switch (simulationKind(finding)) {
    case "not-simulated":
    case "nothing-changed":
      return "Not simulated";
    case "effect-if-removed":
      return "Effect if the link is removed";
    case "link-remains":
      return "Simulated: the link remains";
    case "adds-exceptions":
      return "Simulated, adds exceptions";
    case "checked":
      return "Checked by simulation";
  }
}

function FindingDetail({
  id,
  finding,
  decision,
  repoId,
  aiOff,
  sponsor,
}: {
  id: string;
  finding: Finding;
  decision: string | undefined;
  repoId: string;
  aiOff: boolean;
  sponsor: string | null;
}) {
  const { judgement, origin, trend, priority } = finding;
  const ai = !aiOff && judgement?.status === "ai";
  // Without AI text, or without a judgement at all, the computed template sentence stands in.
  const claimFromModel = judgement && (ai || judgement.status === "template");
  const at = firstAt(finding);
  const since = formatSponsorDate(sponsor);
  const measured = originMeasured(origin);
  return (
    <section id={id} className="detail" aria-label="Selected finding">
      <div className="detail__col">
        <p className="detail__context muted">
          {decision ? (
            <>Exception to: {decision}</>
          ) : (
            "No written decision behind this one. It is found in the code and its history."
          )}
        </p>

        <nav className="detail__links" aria-label="Open this finding">
          <Link className="button" to={viewLink(repoId, "grid", { finding: finding.id })}>
            Show on grid
          </Link>
          <Link className="button" to={viewLink(repoId, "close-up", { finding: finding.id })}>
            Close-up
          </Link>
          {at && (
            <Link
              className="button button--primary"
              to={viewLink(repoId, "code", { finding: finding.id, at })}
            >
              Open code
            </Link>
          )}
        </nav>

        <h3>Why it matters</h3>
        {judgement && claimFromModel ? (
          <>
            <p>
              <Badge origin={ai ? "ai" : "computed"} />
              <Prose text={judgement.claim} />
            </p>
            {ai && (
              <p className="muted small">
                Verdict: <strong>{VERDICT_LABEL[judgement.verdict]}</strong>, {judgement.confidence}{" "}
                confidence
                {judgement.votes.length > 0 &&
                  `, ${judgement.votes.filter((v) => v === judgement.verdict).length} of ${judgement.votes.length} votes`}
                . A verdict never moves a finding in the ranking.
              </p>
            )}
          </>
        ) : (
          <p>
            <Badge origin="computed" />
            <Prose text={finding.summary} />
          </p>
        )}

        <h3>Facts</h3>
        <ul className="chips">
          {finding.facts.map((fact) => {
            const { key, value } = factLabel(fact);
            return (
              <li key={fact.key} className="chip">
                {key} <b>{value}</b>
              </li>
            );
          })}
        </ul>

        <h3>Proposed fix</h3>
        {judgement && judgement.fix.action !== "none" ? (
          claimFromModel ? (
            <p>
              <Badge origin={ai ? "ai" : "computed"} />
              <Prose text={judgement.fix.text} />
              <span className="muted small detail__action">
                {ACTION_LABEL[judgement.fix.action]}
              </span>
            </p>
          ) : (
            <p>
              <Badge origin="computed" />
              {ACTION_LABEL[judgement.fix.action]}
            </p>
          )
        ) : judgement && claimFromModel && judgement.fix.text.trim() !== "" ? (
          // No change to the code is proposed, but the text says why or what to check.
          <p>
            <Badge origin={ai ? "ai" : "computed"} />
            <Prose text={judgement.fix.text} />
          </p>
        ) : (
          <p className="muted">No improvement proposed.</p>
        )}
        <p className="detail__sim">
          <Badge origin="computed" />
          <SimulationText finding={finding} />
        </p>
      </div>

      <div className="detail__col">
        <h3>Evidence</h3>
        <ul className="evidence">
          {finding.evidence.map((evidence) => (
            <li key={evidence.id}>
              <span className="mono evidence__id">{evidence.id}</span>
              {evidence.kind === "lines" &&
              evidence.blob_sha &&
              evidence.start_line !== null &&
              evidence.end_line !== null ? (
                <Link
                  className="evidence__body evidence__link"
                  to={viewLink(repoId, "code", {
                    finding: finding.id,
                    at: `${evidence.blob_sha}:${evidence.start_line}-${evidence.end_line}`,
                  })}
                >
                  <span className="mono evidence__loc">{evidenceLocation(evidence)}</span>
                  <span className="muted small">{evidence.role}</span>
                </Link>
              ) : (
                <span className="evidence__body">
                  <span className="mono evidence__loc">{evidenceLocation(evidence)}</span>
                  <span className="muted small">{evidence.role}</span>
                </span>
              )}
            </li>
          ))}
        </ul>

        <h3>Over time and origin</h3>
        <dl className="kv">
          <dt>Trend</dt>
          <dd>
            {trendLabel(trend.status, since)}, first seen {formatDate(trend.first_seen)}
          </dd>
          <dt>Arrived after {since}</dt>
          <dd>{measured ? `${percent(origin.lines_after_2025_03)} of lines` : "Not measured"}</dd>
          <dt>AI marker</dt>
          <dd>
            {!measured
              ? "Not measured"
              : origin.lines_ai_marked === 0
                ? "no AI signal"
                : `${percent(origin.lines_ai_marked)} of lines carry an explicit marker, a lower bound`}
          </dd>
        </dl>
        <p className="muted small">{origin.note}</p>

        <h3>Priority</h3>
        <ul className="chips">
          <li className="chip">
            Score <b>{priority.score.toFixed(2)}</b>
          </li>
          <li className="chip">
            Authority <b>{priority.A.toFixed(1)}</b>
          </li>
          <li className="chip">
            Breach size <b>{priority.S.toFixed(2)}</b>
          </li>
          <li className="chip">
            Reach <b>{priority.R.toFixed(2)}</b>
          </li>
          <li className="chip">
            Change pressure <b>{priority.P.toFixed(2)}</b>
          </li>
          <li className="chip">
            Ease <b>{priority.ease.toFixed(1)}</b>
          </li>
        </ul>
        <p className="muted small">Arithmetic only: the AI has no influence on the order.</p>

        {finding.caveats.length > 0 && (
          <ul className="caveats muted small">
            {finding.caveats.map((caveat) => (
              <li key={caveat}>{caveat}</li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function SimulationText({ finding }: { finding: Finding }) {
  const kind = simulationKind(finding);
  const simulation: Simulation | null = finding.simulation;
  if (kind === "not-simulated" || !simulation) return <>{NOT_SIMULATED_TEXT}</>;
  if (kind === "nothing-changed") return <>{NOTHING_CHANGED_TEXT}</>;
  const loops =
    simulation.loops_before !== null && simulation.loops_after !== null
      ? `loops ${num(simulation.loops_before)} to ${num(simulation.loops_after)}`
      : "loops not counted";
  const added = simulation.new_exceptions.length;
  const exceptions =
    added === 0 ? "No new exceptions." : `Warning: ${added} new exception${added === 1 ? "" : "s"}.`;
  if (kind === "effect-if-removed") {
    const removed = simulation.links_removed;
    const taken =
      removed === 1
        ? "the 1 link between the two modules is taken away"
        : `all ${num(removed)} links between the two modules are taken away`;
    return (
      <>
        Effect if the link is removed: {taken}, {loops}. {exceptions}
      </>
    );
  }
  const remains = kind === "link-remains";
  return (
    <>
      {remains ? "Simulated: the link remains. " : "Fix checked by simulation: "}
      {remains ? loops[0].toUpperCase() + loops.slice(1) : loops}, {num(simulation.links_removed)} link
      {simulation.links_removed === 1 ? "" : "s"} removed, {num(simulation.links_added)} added.{" "}
      {exceptions}
    </>
  );
}

/** Text with `backtick` spans shown as code, the way the templates write names. */
function Prose({ text }: { text: string }) {
  const parts: ReactNode[] = text.split("`").map((part, i) =>
    i % 2 === 1 ? (
      <code key={i} className="mono">
        {part}
      </code>
    ) : (
      part
    ),
  );
  return <>{parts}</>;
}
