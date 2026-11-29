// A small line chart over dated snapshots with two labelled vertical marks: the comparison date
// and the detected adoption date (spec.md §12.1 asks for both on every chart). The x axis is
// in calendar time, so a mark between two snapshots sits where its date falls.
import { useLayoutEffect, useRef, useState } from "react";
import type { SeriesPoint } from "../../cx/types";
import { cn } from "./cn";

const DAY = 86_400_000;

/** Days since 1970 for an ISO date; NaN when it is not one. */
function dayOf(date: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY : Number.NaN;
}

/** Follows the width of its box, so the chart fills it at any screen width. */
function useWidth(initial: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(initial);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.max(80, Math.floor(entry.contentRect.width)));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

interface Mark {
  key: "sponsor" | "adoption";
  /** What the mark is called in text a reader sees. */
  name: string;
  day: number;
  label: string;
  dash: string;
}

export function SeriesChart({
  series,
  sponsorDate,
  adoptionDate,
  height = 72,
  compact = false,
  color = "var(--primary)",
  domain,
  label,
  className,
}: {
  series: SeriesPoint[];
  sponsorDate: string | null;
  adoptionDate: string | null;
  /** Height of the plot itself; the mark labels and the dated axis are added around it. */
  height?: number;
  /** Short mark labels ("comparison", "adoption") and month-only axis ends, for small charts. */
  compact?: boolean;
  color?: string;
  domain?: [number, number];
  label: string;
  className?: string;
}) {
  const { ref, width } = useWidth(compact ? 200 : 320);
  const points = series.filter((p) => Number.isFinite(dayOf(p.date)));

  if (points.length < 2) {
    return (
      <div ref={ref} className={cn("flex items-center", className)} style={{ minHeight: height }}>
        <span className="font-mono text-[11px] text-muted-foreground">
          {points.length === 1 ? `one value only, at ${points[0]!.date}` : "no stored series"}
        </span>
      </div>
    );
  }

  const rowH = compact ? 11 : 13;
  const baseTop = compact ? 12 : 16;
  const bottom = compact ? 13 : 16;
  const fontSize = compact ? 9 : 10;
  const charW = fontSize * 0.62;
  const pad = 3;

  const d0 = dayOf(points[0]!.date);
  const d1 = dayOf(points.at(-1)!.date);
  const span = d1 - d0 || 1;
  const x = (day: number) => pad + ((day - d0) / span) * (width - pad * 2);

  const values = points.map((p) => p.value);
  const lo = domain?.[0] ?? Math.min(...values);
  const hi = domain?.[1] ?? Math.max(...values);
  const range = hi - lo || 1;

  const marks: Mark[] = [];
  if (sponsorDate) {
    marks.push({
      key: "sponsor",
      name: "comparison",
      day: dayOf(sponsorDate),
      label: compact ? "comparison" : `comparison date ${sponsorDate}`,
      dash: "3 3",
    });
  }
  if (adoptionDate) {
    marks.push({
      key: "adoption",
      name: "adoption",
      day: dayOf(adoptionDate),
      label: compact ? "adoption" : `adoption ${adoptionDate}`,
      dash: "1 2",
    });
  }
  const inRange = marks
    .filter((m) => Number.isFinite(m.day) && m.day >= d0 && m.day <= d1)
    .sort((a, b) => a.day - b.day || (a.key < b.key ? -1 : 1));

  // The earlier mark's label sits left of its line, the later one's right of it, so two close
  // dates do not print over each other; both stay inside the box. If they still overlap, the
  // earlier label moves up one row.
  const placed = inRange.map((m, i) => {
    const mx = x(m.day);
    const w = m.label.length * charW;
    let anchor: "start" | "end" = inRange.length > 1 && i === 0 ? "end" : "start";
    if (anchor === "end" && mx - 3 - w < 0) anchor = "start";
    if (anchor === "start" && mx + 3 + w > width) anchor = "end";
    const x0 = anchor === "end" ? mx - 3 - w : mx + 3;
    return { m, mx, anchor, x0, x1: x0 + w, row: 0 };
  });
  if (
    placed.length === 2 &&
    placed[0]!.x1 + 4 > placed[1]!.x0 &&
    placed[1]!.x1 + 4 > placed[0]!.x0
  ) {
    placed[0]!.row = 1;
  }
  const rows = Math.max(1, ...placed.map((p) => p.row + 1));
  const top = baseTop + (rows - 1) * rowH;
  const total = top + height + bottom;

  const y = (v: number) => top + pad + (1 - (v - lo) / range) * (height - pad * 2);

  const path = points
    .map((p, i) => `${i ? "L" : "M"}${x(dayOf(p.date)).toFixed(1)},${y(p.value).toFixed(1)}`)
    .join("");
  const lastX = x(d1);
  const lastY = y(points.at(-1)!.value);

  const axisStart = compact ? points[0]!.date.slice(0, 7) : points[0]!.date;
  const axisEnd = compact ? points.at(-1)!.date.slice(0, 7) : points.at(-1)!.date;
  const outside = marks.filter((m) => !inRange.includes(m));

  const aria = [
    label,
    `from ${points[0]!.date} to ${points.at(-1)!.date}`,
    ...inRange.map((m) => `${m.name} date marked`),
    ...outside.map((m) => `${m.name} date outside the series`),
  ].join(", ");

  return (
    <div ref={ref} className={cn("min-w-0", className)}>
      <svg
        role="img"
        aria-label={aria}
        width={width}
        height={total}
        viewBox={`0 0 ${width} ${total}`}
        className="block overflow-visible text-muted-foreground"
      >
        <line
          x1={0}
          x2={width}
          y1={top + height}
          y2={top + height}
          stroke="var(--border)"
          strokeWidth={1}
        />
        {placed.map(({ m, mx, anchor, row }) => (
          <g key={m.key}>
            <line
              x1={mx}
              x2={mx}
              y1={top - 2 - row * rowH}
              y2={top + height}
              stroke="currentColor"
              strokeOpacity={0.7}
              strokeWidth={1}
              strokeDasharray={m.dash}
            />
            <text
              x={anchor === "end" ? mx - 3 : mx + 3}
              y={top - 4 - row * rowH}
              textAnchor={anchor}
              fontSize={fontSize}
              className="font-mono"
              fill="currentColor"
            >
              {m.label}
            </text>
          </g>
        ))}
        <path
          d={`${path}L${lastX.toFixed(1)},${top + height}L${x(d0).toFixed(1)},${top + height}Z`}
          fill={color}
          fillOpacity={0.1}
        />
        <path
          d={path}
          fill="none"
          stroke={color}
          strokeWidth={1.5}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <circle cx={lastX} cy={lastY} r={2.5} fill={color} />
        <text
          x={0}
          y={total - 3}
          fontSize={fontSize}
          className="font-mono tabular"
          fill="currentColor"
        >
          {axisStart}
        </text>
        <text
          x={width}
          y={total - 3}
          textAnchor="end"
          fontSize={fontSize}
          className="font-mono tabular"
          fill="currentColor"
        >
          {axisEnd}
        </text>
      </svg>
    </div>
  );
}

/** Explains the two dashed marks; the adoption date may be missing in a run. */
export function SeriesLegend({
  sponsorDate,
  adoptionDate,
  className,
}: {
  sponsorDate: string | null;
  adoptionDate: string | null;
  className?: string;
}) {
  const sample = (dash: string) => (
    <svg width={14} height={12} aria-hidden className="shrink-0 text-muted-foreground">
      <line x1={7} x2={7} y1={0} y2={12} stroke="currentColor" strokeDasharray={dash} />
    </svg>
  );
  return (
    <ul
      className={cn(
        "flex flex-wrap items-center gap-x-5 gap-y-1 font-mono text-[11px] text-muted-foreground",
        className,
      )}
    >
      <li className="flex items-center gap-1.5">
        {sample("3 3")}
        comparison date{" "}
        <span className="text-foreground tabular">{sponsorDate ?? "not in the bundle"}</span>
      </li>
      <li className="flex items-center gap-1.5">
        {sample("1 2")}
        detected adoption date{" "}
        {adoptionDate ? (
          <span className="text-foreground tabular">{adoptionDate}</span>
        ) : (
          <span className="italic">not detected in this run</span>
        )}
      </li>
    </ul>
  );
}
