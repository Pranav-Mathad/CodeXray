// The sections of the written report (spec.md §11.4), one component each, in order.
import type { ReactNode } from "react";
import { Badge } from "../../components/Badge";
import { Status } from "../../components/Status";
import type { Decision, DecisionCheck, ReportFile } from "../../contracts/generated";
import { SOURCE_LABEL } from "../decisions/words";
import { JOBS, count, ofTop, percent, testName, usageTotals, usd, yardstickName } from "./format";

export function Section({
  id,
  title,
  lede,
  children,
}: {
  id: string;
  title: string;
  lede: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="report-section" aria-labelledby={id}>
      <h2 id={id} className="section-title">
        {title}
      </h2>
      <p className="report-section__lede muted">{lede}</p>
      {children}
    </section>
  );
}

const NotMeasured = () => <p className="report-empty">Not measured in this run.</p>;

export function Yardsticks({ rows }: { rows: ReportFile["yardsticks"] }) {
  if (rows.length === 0) return <NotMeasured />;
  return (
    <dl className="report-figures">
      {rows.map((y) => (
        <div key={y.name}>
          <dt>{yardstickName(y.name)}</dt>
          <dd>
            {y.unit === "share"
              ? percent(y.value, 2)
              : Number.isInteger(y.value)
                ? count(y.value)
                : y.value.toFixed(2)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function Healthy({
  decisions,
  atEnd,
}: {
  decisions: Decision[];
  atEnd: Map<string, DecisionCheck>;
}) {
  const rows = decisions.flatMap((d) => {
    const check = atEnd.get(d.id);
    return check && check.status === "holding" ? [{ d, check }] : [];
  });
  if (rows.length === 0) {
    return <p className="report-empty">No decision is holding at the newest snapshot.</p>;
  }
  return (
    <table className="report-table">
      <thead>
        <tr>
          <th>Decision</th>
          <th>Source</th>
          <th className="num">Exceptions</th>
          <th className="num">Checked</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ d, check }) => (
          <tr key={d.id}>
            <td>
              <Status status={check.status} />
              <span className="report-table__statement">{d.statement}</span>
            </td>
            <td>
              <span className="small">{SOURCE_LABEL[d.source.kind]}</span>
              {d.source.path && (
                <span className="mono small muted report-table__path">{d.source.path}</span>
              )}
            </td>
            <td className="num">{check.exceptions}</td>
            <td className="num">{count(check.opportunities)} links</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Coverage({ rows, limits }: { rows: ReportFile["coverage"]; limits: string[] }) {
  return (
    <>
      {rows.length === 0 ? (
        <NotMeasured />
      ) : (
        <div className="table-scroll">
          <table className="report-table">
            <thead>
              <tr>
                <th>Language</th>
                <th className="num">Files read</th>
                <th className="num">With unread regions</th>
                <th className="num">Imports linked</th>
                <th className="num">Outside the project</th>
                <th className="num">Unexplained</th>
                <th className="num">Link agreement</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.language}>
                  <td>{r.language}</td>
                  <td className="num">{count(r.files_read)}</td>
                  <td className="num">{count(r.files_with_unread)}</td>
                  <td className="num">{percent(r.imports_linked_share)}</td>
                  <td className="num">{percent(r.imports_outside_share)}</td>
                  <td className="num">{count(r.imports_unexplained)}</td>
                  <td className="num">
                    {r.link_agreement === null ? (
                      <span className="muted">not compiler-checked</span>
                    ) : (
                      percent(r.link_agreement)
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h3 className="panel-head">Limits</h3>
      {limits.length === 0 ? (
        <NotMeasured />
      ) : (
        <ul className="report-limits">
          {limits.map((limit) => (
            <li key={limit}>{limit}</li>
          ))}
        </ul>
      )}
    </>
  );
}

export function Stability({
  rows,
  weights,
}: {
  rows: ReportFile["stability"];
  weights: ReportFile["weights"];
}) {
  return (
    <>
      {rows.length === 0 ? (
        <NotMeasured />
      ) : (
        <div className="table-scroll">
          <table className="report-table">
            <thead>
              <tr>
                <th>Test</th>
                <th className="num">Top 5 kept</th>
                <th className="num">Top 10 kept</th>
                <th className="num">Rank-biased overlap</th>
                <th>Target</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const kept = ofTop(r.top5_overlap, 5);
                return (
                  <tr key={r.test}>
                    <td>{testName(r.test)}</td>
                    <td className="num strong">{kept} of 5</td>
                    <td className="num">{ofTop(r.top10_overlap, 10)} of 10</td>
                    <td className="num">{r.rbo.toFixed(2)}</td>
                    <td>{kept >= 4 ? "Met" : <span className="report-miss">Not met</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="report-note">
        <Badge origin="computed" />
        Priority weights: breach size {weights.S ?? "?"}, reach {weights.R ?? "?"}, change pressure{" "}
        {weights.P ?? "?"}. They are a judgement, not a published standard.
      </p>
    </>
  );
}

export function Hotspots({ rows }: { rows: ReportFile["hotspots"] }) {
  if (rows.length === 0) return <NotMeasured />;
  return (
    <table className="report-table">
      <thead>
        <tr>
          <th>File</th>
          <th className="num">Changes, last 3 months</th>
          <th className="num">Expected from the prior 9</th>
          <th className="num">z</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((h) => (
          <tr key={h.node_id}>
            <td className="mono small">{h.path}</td>
            <td className="num strong">{count(h.recent)}</td>
            <td className="num">{h.prior.toFixed(1)}</td>
            <td className="num">{h.z.toFixed(1)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Usage({ rows }: { rows: ReportFile["usage"] }) {
  if (rows.length === 0) {
    return (
      <p className="report-empty">
        Not measured in this run: no AI call was recorded. The report is complete without one.
      </p>
    );
  }
  const totals = usageTotals(rows);
  return (
    <div className="table-scroll">
      <table className="report-table">
        <thead>
          <tr>
            <th>Job</th>
            <th>Model</th>
            <th className="num">Calls</th>
            <th className="num">From cache</th>
            <th className="num">Tokens in</th>
            <th className="num">Tokens out</th>
            <th className="num">Cost</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.job}-${r.model}`}>
              <td>{JOBS[r.job] ?? r.job}</td>
              <td className="mono small">{r.model}</td>
              <td className="num">{count(r.calls)}</td>
              <td className="num">{count(r.cached_calls)}</td>
              <td className="num">{count(r.input_tokens)}</td>
              <td className="num">{count(r.output_tokens)}</td>
              <td className="num">{usd(r.cost_usd)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th>Total</th>
            <th />
            <th className="num">{count(totals.calls)}</th>
            <th className="num" />
            <th className="num">{count(totals.input_tokens)}</th>
            <th className="num">{count(totals.output_tokens)}</th>
            <th className="num">{usd(totals.cost_usd)}</th>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
