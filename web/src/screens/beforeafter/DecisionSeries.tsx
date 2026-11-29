// Conformance per decision and the project yardsticks at every snapshot date, with the
// sponsor date and the repository's own adoption date marked (spec.md §12.1, §12.2).
import { formatDate, formatSponsorDate } from "../../components/Shell";
import { StatusGlyph } from "../../components/Status";
import type { Decision, DecisionCheck, YardstickSeries } from "../../contracts/generated";
import { percent } from "../decisions/words";
import { yardstickLabel, yardstickValue } from "./compare";

interface Point {
  date: string;
  value: number;
}

const W = 260;
const H = 52;
const PAD = 6;

/** One series over time with the two date markers, drawn only inside the series' range. */
function SeriesLine({
  points,
  sponsor,
  adoption,
  label,
}: {
  points: Point[];
  sponsor: string | null;
  adoption: string | null;
  label: string;
}) {
  if (points.length === 0) return null;
  const times = points.map((p) => Date.parse(p.date));
  const t0 = Math.min(...times);
  const t1 = Math.max(...times);
  let lo = Math.min(...points.map((p) => p.value));
  let hi = Math.max(...points.map((p) => p.value));
  if (hi - lo < 1e-9) {
    lo -= 1;
    hi += 1;
  }
  const x = (t: number) => (t1 === t0 ? W / 2 : PAD + ((t - t0) / (t1 - t0)) * (W - 2 * PAD));
  const y = (v: number) => PAD + (1 - (v - lo) / (hi - lo)) * (H - 2 * PAD);
  const marker = (date: string | null) => {
    if (!date) return null;
    const t = Date.parse(date);
    return t >= t0 && t <= t1 ? x(t) : null;
  };
  const sponsorAt = marker(sponsor);
  const adopted = marker(adoption);
  const last = points[points.length - 1]!;

  return (
    <svg
      className="series"
      width={W}
      height={H}
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={label}
    >
      {sponsorAt !== null && (
        <line className="series__sponsor" x1={sponsorAt} x2={sponsorAt} y1={1} y2={H - 1} />
      )}
      {adopted !== null && (
        <line className="series__adoption" x1={adopted} x2={adopted} y1={1} y2={H - 1} />
      )}
      {points.length > 1 && (
        <polyline
          className="series__line"
          points={points
            .map((p, i) => `${x(times[i]!).toFixed(1)},${y(p.value).toFixed(1)}`)
            .join(" ")}
        />
      )}
      {points.map((p, i) => (
        <circle
          key={p.date}
          className="series__dot"
          cx={x(times[i]!)}
          cy={y(p.value)}
          r={p === last ? 3.5 : 2}
        />
      ))}
    </svg>
  );
}

/** `sponsor` and `adoption` are ISO dates from the bundle, or null when it has none. */
export function SeriesKey({
  sponsor,
  adoption,
}: {
  sponsor: string | null;
  adoption: string | null;
}) {
  return (
    <p className="series-key small muted">
      {sponsor && (
        <span>
          <i className="series-key__sponsor" aria-hidden="true" />
          {formatSponsorDate(sponsor)}, the sponsor date
        </span>
      )}
      {adoption && (
        <span>
          <i className="series-key__adoption" aria-hidden="true" />
          {formatDate(adoption)}, adoption detected in this repository
        </span>
      )}
    </p>
  );
}

export function DecisionSeries({
  decisions,
  checks,
  order,
  sponsor,
  adoption,
}: {
  decisions: Decision[];
  checks: DecisionCheck[];
  order: Map<string, number>;
  sponsor: string | null;
  adoption: string | null;
}) {
  const rows = decisions.flatMap((decision) => {
    const series = checks
      .filter((c) => c.decision_id === decision.id)
      .sort((a, b) => (order.get(a.snapshot_sha) ?? 0) - (order.get(b.snapshot_sha) ?? 0));
    return series.length > 0 ? [{ decision, series }] : [];
  });
  if (rows.length === 0)
    return <p className="muted small">No decision was checked at these dates.</p>;

  return (
    <ul className="series-rows">
      {rows.map(({ decision, series }) => {
        const first = series[0]!;
        const last = series[series.length - 1]!;
        return (
          <li key={decision.id} className="series-row">
            <span className="series-row__name">
              <StatusGlyph status={last.status} />
              {decision.statement}
            </span>
            <SeriesLine
              points={series.map((c) => ({ date: c.snapshot_date, value: c.conformance }))}
              sponsor={sponsor}
              adoption={adoption}
              label={`Conformance of "${decision.statement}": ${series
                .map((c) => `${percent(c.conformance)} on ${c.snapshot_date}`)
                .join(", ")}`}
            />
            <span className="series-row__value">
              <b>{percent(last.conformance)}</b>
              <span className="muted small">
                {first === last
                  ? "one snapshot"
                  : `was ${percent(first.conformance)} on ${formatDate(first.snapshot_date)}`}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function YardstickSeriesList({
  yardsticks,
  sponsor,
  adoption,
}: {
  yardsticks: YardstickSeries[];
  sponsor: string | null;
  adoption: string | null;
}) {
  if (yardsticks.length === 0) return null;
  return (
    <ul className="series-rows">
      {yardsticks.map((y) => {
        const points = y.series.map((p) => ({ date: p.snapshot_date, value: p.value }));
        const first = points[0];
        const last = points[points.length - 1];
        return (
          <li key={y.name} className="series-row">
            <span className="series-row__name">{yardstickLabel(y.name)}</span>
            <SeriesLine
              points={points}
              sponsor={sponsor}
              adoption={adoption}
              label={`${yardstickLabel(y.name)}: ${points
                .map((p) => `${yardstickValue(y.name, p.value)} on ${p.date}`)
                .join(", ")}`}
            />
            <span className="series-row__value">
              {last && <b>{yardstickValue(y.name, last.value)}</b>}
              {first && last && first !== last && (
                <span className="muted small">
                  was {yardstickValue(y.name, first.value)} on {formatDate(first.date)}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
