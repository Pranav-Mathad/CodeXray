export interface SparkPoint {
  date: string;
  value: number;
}

interface Props {
  points: SparkPoint[];
  /** Dates to mark with a dashed vertical line, such as the sponsor date. */
  marks?: string[];
  width?: number;
  height?: number;
  label: string;
}

/**
 * A small line of values over snapshot dates. Points are spaced by date, so an uneven
 * series (quarters plus 1 March 2025) keeps its true shape.
 */
export function Sparkline({ points, marks = [], width = 120, height = 28, label }: Props) {
  if (points.length === 0) return null;
  const pad = 3;
  const times = points.map((point) => Date.parse(point.date));
  const t0 = Math.min(...times);
  const t1 = Math.max(...times);
  const values = points.map((point) => point.value);
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  // A flat series is drawn in the middle, not pinned to an edge.
  if (hi - lo < 1e-9) {
    lo -= 1;
    hi += 1;
  }
  const x = (t: number) =>
    t1 === t0 ? width / 2 : pad + ((t - t0) / (t1 - t0)) * (width - 2 * pad);
  const y = (v: number) => pad + (1 - (v - lo) / (hi - lo)) * (height - 2 * pad);
  const coords = points.map((point, i) => [x(times[i]!), y(point.value)] as const);
  const last = coords[coords.length - 1]!;

  return (
    <svg
      className="sparkline"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label}
    >
      {marks
        .map((date) => Date.parse(date))
        .filter((t) => t > t0 && t < t1)
        .map((t) => (
          <line key={t} className="sparkline__mark" x1={x(t)} x2={x(t)} y1={1} y2={height - 1} />
        ))}
      {coords.length > 1 && (
        <polyline
          className="sparkline__line"
          points={coords.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(" ")}
        />
      )}
      <circle className="sparkline__end" cx={last[0]} cy={last[1]} r={2.5} />
    </svg>
  );
}
