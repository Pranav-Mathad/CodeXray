// The written report (spec.md §11.4): what the tool measured, what it could not see, how
// stable its ranking is, and what the AI did. It prints as the report.
import "./report/report.css";
import { formatDate } from "../components/Shell";
import type { Bundle } from "../data/bundle";
import {
  Coverage,
  Healthy,
  Hotspots,
  Section,
  Stability,
  Usage,
  Yardsticks,
} from "./report/Sections";

export function Report({ bundle }: { bundle: Bundle }) {
  const { report, index, decisions } = bundle;
  const atEnd = new Map(
    decisions.checks.filter((c) => c.snapshot_sha === index.end_sha).map((c) => [c.decision_id, c]),
  );
  const date = index.snapshots.find((s) => s.sha === index.end_sha)?.date;

  return (
    <article className="report">
      <header className="report-head">
        <h1 className="screen-title">Report</h1>
        <p className="muted">
          {index.repo} at commit <span className="mono">{index.end_sha.slice(0, 7)}</span>
          {date && <>, {formatDate(date)}</>}. Every figure on this page is computed by ordinary
          code from the repository.
        </p>
        <button type="button" className="button report-print" onClick={() => window.print()}>
          Print the report
        </button>
      </header>

      <Section
        id="r-yardsticks"
        title="Project yardsticks"
        lede="The same measures for every project and every date. They carry no grade."
      >
        <Yardsticks rows={report.yardsticks} />
      </Section>

      <Section
        id="r-healthy"
        title="What is healthy"
        lede="Decisions that hold at the newest snapshot. A decision with no exceptions is a result too."
      >
        <Healthy decisions={decisions.decisions} atEnd={atEnd} />
      </Section>

      <Section
        id="r-coverage"
        title="What was read and what was not"
        lede="Files read per language, how many imports were linked, and how far the links agree with an independent check."
      >
        <Coverage rows={report.coverage} limits={report.limits} />
      </Section>

      <Section
        id="r-stability"
        title="How stable the ranking is"
        lede="The top findings under small changes to the input. The target is at least 4 of the top 5 unchanged in every test."
      >
        <Stability rows={report.stability} weights={report.weights} />
      </Section>

      <Section
        id="r-hotspots"
        title="Emerging hotspots"
        lede="Files changing much faster in the last 3 months than in the 9 before. New files and restructuring commits are left out."
      >
        <Hotspots rows={report.hotspots} />
      </Section>

      <Section
        id="r-usage"
        title="AI usage"
        lede="Every model call for this analysis. The AI reads and writes prose only: it never detects, counts or ranks, and the ranking uses no AI."
      >
        <Usage rows={report.usage} />
      </Section>
    </article>
  );
}
