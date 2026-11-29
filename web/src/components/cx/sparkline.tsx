import { cn } from "./cn";

/**
 * Index of the first date on or after `date`, for the dashed date mark on a sparkline;
 * undefined when there is no such date or no date to mark.
 */
export function markIndex(dates: readonly string[], date: string | null): number | undefined {
  if (!date) return undefined;
  const i = dates.findIndex((d) => d >= date);
  return i >= 0 ? i : undefined;
}

export function Sparkline({
  values,
  mark,
  width = 120,
  height = 28,
  color = "var(--primary)",
  domain,
  className,
  label,
  area = false,
}: {
  values: number[];
  /** Index of the point to mark with a dashed line, usually the sponsor date. */
  mark?: number;
  width?: number;
  height?: number;
  color?: string;
  domain?: [number, number];
  className?: string;
  label: string;
  area?: boolean;
}) {
  if (values.length < 2) return null;
  const lo = domain?.[0] ?? Math.min(...values);
  const hi = domain?.[1] ?? Math.max(...values);
  const span = hi - lo || 1;
  const pad = 2;
  const x = (i: number) => pad + (i * (width - pad * 2)) / (values.length - 1);
  const y = (v: number) => pad + (1 - (v - lo) / span) * (height - pad * 2);
  const d = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const last = values.length - 1;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className={cn("shrink-0 overflow-visible", className)}
    >
      {mark !== undefined && mark >= 0 && (
        <line
          x1={x(mark)}
          x2={x(mark)}
          y1={0}
          y2={height}
          stroke="currentColor"
          strokeOpacity={0.25}
          strokeDasharray="2 2"
        />
      )}
      {area && (
        <path d={`${d}L${x(last)},${height}L${x(0)},${height}Z`} fill={color} fillOpacity={0.1} />
      )}
      <path
        d={d}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx={x(last)} cy={y(values[last]!)} r={2.5} fill={color} />
    </svg>
  );
}
