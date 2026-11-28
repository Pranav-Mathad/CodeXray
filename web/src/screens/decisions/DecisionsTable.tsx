import { Status } from "../../components/Status";
import { Sparkline } from "../../components/Sparkline";
import type { Decision, DecisionCheck } from "../../contracts/generated";
import { SOURCE_LABEL, num, percent, sourceLocation } from "./words";

interface Props {
  decisions: Decision[];
  /** The check of each decision at the newest snapshot. */
  atEnd: Map<string, DecisionCheck>;
  /** Every check of each decision, oldest snapshot first. */
  series: Map<string, DecisionCheck[]>;
  /** Dates marked on every sparkline, such as the sponsor date. */
  marks: string[];
}

export function DecisionsTable({ decisions, atEnd, series, marks }: Props) {
  return (
    <div className="table-scroll">
      <table className="dtable">
        <thead>
          <tr>
            <th className="dtable__status">Status</th>
            <th>Decision</th>
            <th>Source</th>
            <th className="num">Conformance</th>
            <th>Over time</th>
            <th className="num">Exceptions</th>
          </tr>
        </thead>
        <tbody>
          {decisions.map((decision) => {
            const check = atEnd.get(decision.id);
            const checkable = decision.shape !== null;
            const location = sourceLocation(decision.source);
            const points = (series.get(decision.id) ?? []).map((c) => ({
              date: c.snapshot_date,
              value: c.conformance,
            }));
            return (
              <tr key={decision.id}>
                <td className="dtable__status">
                  {check ? (
                    <Status status={check.status} />
                  ) : (
                    <span className="muted">
                      {checkable
                        ? "Not checked at this snapshot"
                        : "Written, not machine-checkable"}
                    </span>
                  )}
                </td>
                <td className="dtable__decision">
                  <span className="dtable__statement">{decision.statement}</span>
                  {checkable && (
                    <span className="mono muted dtable__rule">
                      {decision.shape}({argsText(decision.args)})
                    </span>
                  )}
                </td>
                <td className="dtable__source">
                  <span className="dtable__source-kind">{SOURCE_LABEL[decision.source.kind]}</span>
                  {location && (
                    <span className="mono muted dtable__source-path" title={location}>
                      {location}
                    </span>
                  )}
                </td>
                <td
                  className="num strong dtable__conf"
                  data-label={check ? "conformance" : undefined}
                >
                  {check ? percent(check.conformance) : ""}
                </td>
                <td className="dtable__trend">
                  {check && points.length > 0 && (
                    <Sparkline
                      points={points}
                      marks={marks}
                      label={`Conformance ${points.map((p) => `${percent(p.value)} on ${p.date}`).join(", ")}`}
                    />
                  )}
                </td>
                <td
                  className={`num dtable__ex ${check && check.exceptions > 0 ? "exceptions--some" : "muted"}`}
                  data-label={
                    check ? (check.exceptions === 1 ? "exception" : "exceptions") : undefined
                  }
                >
                  {check ? num(check.exceptions) : ""}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function argsText(args: Decision["args"]): string {
  return Object.keys(args)
    .sort()
    .map((key) => {
      const value = args[key];
      return Array.isArray(value) ? value.join(" | ") : String(value);
    })
    .join(", ");
}

/** Decisions with zero exceptions are a result too (spec.md §2, principle 7). */
export function Healthy({
  decisions,
  atEnd,
  series,
}: Pick<Props, "decisions" | "atEnd" | "series">) {
  const healthy = decisions.flatMap((decision) => {
    const check = atEnd.get(decision.id);
    if (!check || check.exceptions > 0) return [];
    const all = series.get(decision.id) ?? [];
    const always = all.length > 1 && all.every((c) => c.exceptions === 0);
    return [{ decision, check, always, dates: all.length }];
  });
  if (healthy.length === 0) return null;
  return (
    <section className="healthy" aria-labelledby="healthy-title">
      <h2 id="healthy-title" className="section-title">
        What is healthy
      </h2>
      <ul className="healthy__list">
        {healthy.map(({ decision, check, always, dates }) => (
          <li key={decision.id}>
            <svg className="healthy__tick" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M20 6 9 17l-5-5" />
            </svg>
            <span>
              <strong>{decision.statement}</strong> 0 exceptions in {num(check.opportunities)}{" "}
              {check.opportunities === 1 ? "link" : "links"} checked
              {always
                ? dates === 2
                  ? ", at both snapshot dates."
                  : `, at all ${dates} snapshot dates.`
                : "."}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
