// Screen 1, the opening screen (spec.md §10.2): the verdict, the decisions with their
// status, and the ranked exceptions to fix first.
import "./decisions/decisions.css";
import { Link, useSearchParams } from "react-router";
import { formatDate } from "../components/Shell";
import { STATUSES, StatusGlyph } from "../components/Status";
import type { Decision, DecisionCheck } from "../contracts/generated";
import { type Bundle, sponsorDate } from "../data/bundle";
import { useView, viewLink } from "../data/view";
import { DecisionsTable, Healthy } from "./decisions/DecisionsTable";
import { FixFirst } from "./decisions/FixFirst";
import { TYPE_LABEL } from "./decisions/words";
import { Yardsticks } from "./decisions/Yardsticks";

export function verdictSentence(decisions: Decision[], checksAtEnd: DecisionCheck[]): string {
  const checkable = decisions.filter((decision) => decision.shape !== null).length;
  const holding = checksAtEnd.filter((check) => check.status === "holding").length;
  if (checkable === 0) return "No checkable decisions were found.";
  return `${holding} of ${checkable} checkable decisions ${holding === 1 ? "is" : "are"} holding.`;
}

export function Decisions({ bundle }: { bundle: Bundle }) {
  const [params, setParams] = useSearchParams();
  const view = useView();
  const aiOff = view.ai === "off";
  const selectedId = params.get("finding");

  const { index } = bundle;
  const { decisions, checks } = bundle.decisions;
  const order = new Map(index.snapshots.map((snapshot, i) => [snapshot.sha, i]));
  const atEnd = new Map(
    checks
      .filter((check) => check.snapshot_sha === index.end_sha)
      .map((check) => [check.decision_id, check]),
  );
  const series = new Map<string, DecisionCheck[]>();
  for (const check of [...checks].sort(
    (a, b) => (order.get(a.snapshot_sha) ?? 0) - (order.get(b.snapshot_sha) ?? 0),
  )) {
    series.set(check.decision_id, [...(series.get(check.decision_id) ?? []), check]);
  }
  const marks = index.snapshots.filter((s) => s.role === "sponsor_date").map((s) => s.date);
  const endDate = index.snapshots.find((s) => s.sha === index.end_sha)?.date;
  const findings = bundle.findings.findings;
  const notCheckable = decisions.filter((d) => d.shape === null).length;

  const select = (id: string | null) =>
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (id) next.set("finding", id);
        else next.delete("finding");
        return next;
      },
      { replace: true },
    );

  const top = findings[0];
  const openTop = () => {
    if (!top) return;
    select(top.id);
    // Wait for the row to open, then bring it into view and give it keyboard focus.
    requestAnimationFrame(() => {
      const row = [...document.querySelectorAll<HTMLElement>("[data-finding]")].find(
        (element) => element.dataset.finding === top.id,
      );
      row?.scrollIntoView?.({ behavior: "smooth", block: "start" });
      row?.focus({ preventScroll: true });
    });
  };

  return (
    <div className="decisions">
      <div className="decisions__top">
        <div className="decisions__verdict">
          <h1 className="verdict">{verdictSentence(decisions, [...atEnd.values()])}</h1>
          <p className="decisions__context">
            <span>{index.repo}</span> at commit{" "}
            <span className="mono">{index.end_sha.slice(0, 7)}</span>
            {endDate && <>, {formatDate(endDate)}</>}. {decisions.length} decisions found,{" "}
            {decisions.length - notCheckable} of them checkable by machine.
          </p>
          <ul className="status-row" aria-label="Decisions by status at the newest snapshot">
            {STATUSES.map((status) => {
              const count = [...atEnd.values()].filter((c) => c.status === status.key).length;
              return (
                <li key={status.key} className={count === 0 ? "is-zero" : undefined}>
                  <span className="status">
                    <StatusGlyph status={status.key} />
                    {status.label}
                  </span>
                  <b>{count}</b>
                </li>
              );
            })}
            {notCheckable > 0 && (
              <li>
                <span className="muted">Not machine-checkable</span>
                <b>{notCheckable}</b>
              </li>
            )}
          </ul>

          {top && (
            <div className="start">
              <button type="button" className="button button--primary" onClick={openTop}>
                Open the top exception
                <svg className="button__icon" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M5 12h14M13 6l6 6-6 6" />
                </svg>
              </button>
              <span className="start__title">
                <span className="start__rank">Rank 1</span>
                {TYPE_LABEL[top.type]}, priority {top.priority.score.toFixed(2)}
              </span>
            </div>
          )}
        </div>
        <Yardsticks yardsticks={bundle.report.yardsticks} />
      </div>

      <section aria-labelledby="decisions-title">
        <h2 id="decisions-title" className="section-title">
          Decisions
        </h2>
        <DecisionsTable decisions={decisions} atEnd={atEnd} series={series} marks={marks} />
        {marks.length > 0 && (
          <p className="footnote">
            The dashed line in each chart marks {formatDate(marks[0]!)}, the date the before and
            after comparison uses.
          </p>
        )}
      </section>

      <section aria-labelledby="fix-title">
        <div className="section-head">
          <h2 id="fix-title" className="section-title">
            Fix first
          </h2>
          <span className="muted small">
            {findings.length} {findings.length === 1 ? "finding" : "findings"}, ranked by priority
          </span>
        </div>
        {bundle.report.batch_simulation && (
          <div className="batch-line">
            <p>
              Applying all {bundle.report.batch_simulation.fixes_applied} cheap-loop fixes: loops{" "}
              {bundle.report.batch_simulation.loops_before} to{" "}
              {bundle.report.batch_simulation.loops_after}
            </p>
            <Link className="button" to={viewLink(index.repo_id, "grid", { fix: "all" })}>
              See it on the grid
            </Link>
          </div>
        )}
        <FixFirst
          findings={findings}
          decisions={decisions}
          selectedId={selectedId}
          onSelect={select}
          repoId={index.repo_id}
          aiOff={aiOff}
          sponsor={sponsorDate(index)}
        />
      </section>

      <Healthy decisions={decisions} atEnd={atEnd} series={series} />
    </div>
  );
}
