// The impact at a glance: each stored measure at the comparison date against now, drawn as two
// dots on one line, with whether that is better or worse and how fast it moved before and after.
// Every value is a stored series point; this file only compares two of them.
import { ComputedMark } from "../../components/cx/badges";
import { cn } from "../../components/cx/cn";
import { allFindings } from "../../components/cx/finding-fix";
import { STATUS, fmt, pct } from "../../cx/meta";
import type { Finding, RepoBundle, SeriesPoint } from "../../cx/types";

const WORSE = STATUS.slipping.color;
const BETTER = STATUS.holding.color;
/** A move smaller than this share of the old value reads as "about the same". */
const SAME = 0.03;

type Verdict = "worse" | "better" | "same";

interface Measure {
  /** Stored yardstick name. */
  series: string;
  label: string;
  question: string;
  lowerIsBetter: boolean;
  format: (v: number) => string;
  /** Formats a change per month. */
  pace: (v: number) => string;
}

const sign = (v: number) => (v > 0 ? "+" : v < 0 ? "−" : "±");

const MEASURES: Measure[] = [
  {
    series: "against_grain_share",
    label: "Backward links",
    question: "Does shared code reach back up into features?",
    lowerIsBetter: true,
    format: (v) => pct(v),
    pace: (v) => `${sign(v)}${Math.abs(v * 100).toFixed(2)} pts`,
  },
  {
    series: "two_way_module_pairs",
    label: "Two-way dependencies",
    question: "Are modules more tangled with each other?",
    lowerIsBetter: true,
    format: (v) => fmt(Math.round(v)),
    pace: (v) => `${sign(v)}${Math.abs(v).toFixed(1)}`,
  },
  {
    series: "exceptions_per_kloc",
    label: "Rule breaks per 1,000 lines",
    question: "Does new code break the recorded decisions more often?",
    lowerIsBetter: true,
    format: (v) => v.toFixed(2),
    pace: (v) => `${sign(v)}${Math.abs(v).toFixed(3)}`,
  },
  {
    series: "decisions_holding",
    label: "Decisions still holding",
    question: "How many architecture decisions are still kept?",
    lowerIsBetter: false,
    format: (v) => fmt(Math.round(v)),
    pace: (v) => `${sign(v)}${Math.abs(v).toFixed(2)}`,
  },
];

/** The stored point on the date, or the last one before it. */
function pointAt(series: SeriesPoint[], date: string): SeriesPoint | null {
  let hit: SeriesPoint | null = null;
  for (const p of series) if (p.date <= date) hit = p;
  return hit;
}

/** Months between two ISO dates, at least a tenth of a month. */
function months(a: string, b: string): number {
  const d = (Date.parse(b) - Date.parse(a)) / (1000 * 60 * 60 * 24 * 30.44);
  return Math.max(0.1, d);
}

function verdictOf(m: Measure, before: number, now: number): Verdict {
  const base = Math.max(Math.abs(before), 1e-9);
  if (Math.abs(now - before) / base < SAME) return "same";
  const rose = now > before;
  return rose === m.lowerIsBetter ? "worse" : "better";
}

interface Row {
  m: Measure;
  before: SeriesPoint;
  now: SeriesPoint;
  verdict: Verdict;
  /** Change per month before the comparison date and after it; null without enough points. */
  paceBefore: number | null;
  paceAfter: number;
}

function rowsOf(repo: RepoBundle, compareDate: string): Row[] {
  return MEASURES.flatMap((m) => {
    const s = repo.yardstickSeries[m.series] ?? [];
    const before = pointAt(s, compareDate);
    const now = s.at(-1);
    if (!before || !now || now === before) return [];
    const first = s[0];
    const paceBefore =
      first && first !== before
        ? (before.value - first.value) / months(first.date, before.date)
        : null;
    const paceAfter = (now.value - before.value) / months(before.date, now.date);
    return [
      { m, before, now, verdict: verdictOf(m, before.value, now.value), paceBefore, paceAfter },
    ];
  });
}

const VERDICT_TEXT: Record<Verdict, string> = {
  worse: "Worse",
  better: "Better",
  same: "About the same",
};

function VerdictTag({ v }: { v: Verdict }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-sm font-medium whitespace-nowrap">
      <span
        aria-hidden
        className="size-2.5 rounded-full"
        style={{
          background: v === "worse" ? WORSE : v === "better" ? BETTER : "var(--muted-foreground)",
        }}
      />
      {VERDICT_TEXT[v]}
    </span>
  );
}

/** Two dots on one line: hollow is then, filled is now. The line between them carries the verdict. */
function Dumbbell({ row }: { row: Row }) {
  const { before, now, verdict } = row;
  const hi = Math.max(before.value, now.value) * 1.12 || 1;
  const x = (v: number) => 8 + (v / hi) * 284;
  const color =
    verdict === "worse" ? WORSE : verdict === "better" ? BETTER : "var(--muted-foreground)";
  const a = x(before.value);
  const b = x(now.value);
  const dir = b >= a ? 1 : -1;
  return (
    <svg viewBox="0 0 300 24" className="h-6 w-full" aria-hidden preserveAspectRatio="none">
      <line x1={8} x2={292} y1={12} y2={12} stroke="var(--border)" strokeWidth={2} />
      <line
        x1={a}
        x2={b - dir * 7}
        y1={12}
        y2={12}
        stroke={color}
        strokeWidth={4}
        strokeLinecap="round"
      />
      <circle
        cx={a}
        cy={12}
        r={5.5}
        fill="var(--card)"
        stroke="var(--muted-foreground)"
        strokeWidth={2}
      />
      <circle cx={b} cy={12} r={6.5} fill={color} />
    </svg>
  );
}

function paceText(row: Row): string | null {
  const { paceBefore: pb, paceAfter: pa, m } = row;
  if (pb === null) return null;
  const word = (v: number) => (Math.abs(v) < 1e-9 ? "flat" : `${m.pace(v)} a month`);
  return `Before: ${word(pb)}. After: ${word(pa)}.`;
}

/** How the pace after the comparison date compares with the pace before it. */
function momentum(row: Row): string | null {
  const { paceBefore: pb, paceAfter: pa } = row;
  if (pb === null || Math.abs(pa) < 1e-9) return null;
  if (Math.abs(pb) < 1e-9) return pa > 0 ? "started rising" : "started falling";
  if (Math.sign(pb) !== Math.sign(pa)) return pa > 0 ? "turned upward" : "turned downward";
  const r = Math.abs(pa) / Math.abs(pb);
  if (r >= 1.25) return "moving faster than before";
  if (r <= 0.8) return "moving slower than before";
  return "same pace as before";
}

function MeasureRow({ row, compact }: { row: Row; compact: boolean }) {
  const { m, before, now, verdict } = row;
  const pace = compact ? null : paceText(row);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-2 px-5 py-4 md:grid-cols-[minmax(0,1.1fr)_5rem_minmax(8rem,1fr)_5rem_10.5rem]">
      <div className="min-w-0">
        <p className="font-medium">{m.label}</p>
        <p className="text-sm text-muted-foreground">
          {m.question}{" "}
          <span className="whitespace-nowrap">
            ({m.lowerIsBetter ? "lower" : "higher"} is better)
          </span>
        </p>
        {pace && <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">{pace}</p>}
      </div>
      <span className="hidden text-right font-mono text-sm text-muted-foreground tabular md:block">
        {m.format(before.value)}
      </span>
      <div className="col-span-2 flex items-center gap-3 md:col-span-1">
        <span className="font-mono text-xs text-muted-foreground tabular md:hidden">
          {m.format(before.value)}
        </span>
        <Dumbbell row={row} />
        <span className="font-mono text-sm font-semibold tabular md:hidden">
          {m.format(now.value)}
        </span>
      </div>
      <span className="hidden font-mono text-lg font-semibold tabular md:block">
        {m.format(now.value)}
      </span>
      <span className="col-start-2 row-start-1 flex flex-col items-end gap-0.5 justify-self-end md:col-start-auto md:row-start-auto md:items-start md:justify-self-start">
        <VerdictTag v={verdict} />
        {!compact && momentum(row) && (
          <span className="pl-4 text-xs text-muted-foreground">{momentum(row)}</span>
        )}
      </span>
    </li>
  );
}

const TREND_PARTS: { key: Finding["trend"]["status"]; label: string; color: string }[] = [
  { key: "new_since_2025_03", label: "new since March 2025", color: "var(--foreground)" },
  { key: "worse", label: "getting worse", color: WORSE },
  { key: "unchanged", label: "unchanged", color: "var(--border)" },
  { key: "better", label: "improving", color: BETTER },
];

/** Every ranked problem, split by how it moved over the snapshots. */
function ProblemTrend({ repo }: { repo: RepoBundle }) {
  const all = allFindings(repo);
  if (all.length === 0) return null;
  const counts = TREND_PARTS.map((p) => ({
    ...p,
    n: all.filter((f) => f.trend.status === p.key).length,
  }));
  return (
    <div className="flex flex-col gap-3 border-t px-5 py-4">
      <p className="font-medium">The {fmt(all.length)} problems found, by how they moved</p>
      <div
        className="flex h-3 overflow-hidden rounded-full bg-muted"
        role="img"
        aria-label={counts.map((c) => `${c.n} ${c.label}`).join(", ")}
      >
        {counts.map(
          (c) =>
            c.n > 0 && (
              <span
                key={c.key}
                style={{ width: `${(c.n / all.length) * 100}%`, background: c.color }}
                className="border-r-2 border-card last:border-r-0"
              />
            ),
        )}
      </div>
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
        {counts.map((c) => (
          <li key={c.key} className="flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-full" style={{ background: c.color }} />
            <span className="font-mono font-semibold text-foreground tabular">{fmt(c.n)}</span>{" "}
            {c.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** "3 measures got worse and 1 got better." */
function Headline({ rows }: { rows: Row[] }) {
  const n = (v: Verdict) => rows.filter((r) => r.verdict === v).length;
  const parts: { v: Verdict; text: string }[] = [];
  if (n("worse")) parts.push({ v: "worse", text: `${n("worse")} got worse` });
  if (n("better")) parts.push({ v: "better", text: `${n("better")} got better` });
  if (n("same")) parts.push({ v: "same", text: `${n("same")} stayed about the same` });
  return (
    <p className="text-xl leading-snug font-semibold text-balance md:text-2xl">
      Of {rows.length} measures,{" "}
      {parts.map((p, i) => (
        <span key={p.v}>
          {i > 0 && (i === parts.length - 1 ? " and " : ", ")}
          <span
            style={{
              color: p.v === "worse" ? "#9a6a00" : p.v === "better" ? "#007a59" : undefined,
            }}
          >
            {p.text}
          </span>
        </span>
      ))}
      .
    </p>
  );
}

export function Impact({
  repo,
  compareDate,
  compact = false,
}: {
  repo: RepoBundle;
  compareDate: string;
  compact?: boolean;
}) {
  const rows = rowsOf(repo, compareDate);
  if (rows.length === 0) return null;
  const nowDate = rows[0].now.date;
  const size = repo.yardstickSeries.cross_module_links ?? [];
  const sizeBefore = pointAt(size, compareDate);
  const sizeNow = size.at(-1);
  const grew =
    sizeBefore && sizeNow && sizeBefore.value > 0
      ? (sizeNow.value - sizeBefore.value) / sizeBefore.value
      : null;
  return (
    <div className="flex flex-col gap-4">
      <Headline rows={rows} />
      <div className="overflow-hidden rounded-lg border bg-card">
        <div className="hidden grid-cols-[minmax(0,1.1fr)_5rem_minmax(8rem,1fr)_5rem_10.5rem] gap-x-6 border-b px-5 py-2.5 font-mono text-[11px] text-muted-foreground md:grid">
          <span>measure</span>
          <span className="text-right">{compareDate}</span>
          <span className="flex items-center gap-3">
            <svg width="14" height="14" aria-hidden>
              <circle
                cx="7"
                cy="7"
                r="5"
                fill="var(--card)"
                stroke="var(--muted-foreground)"
                strokeWidth="2"
              />
            </svg>
            then
            <svg width="14" height="14" aria-hidden>
              <circle cx="7" cy="7" r="6" fill="var(--foreground)" />
            </svg>
            now
          </span>
          <span>{nowDate}</span>
          <span>since then</span>
        </div>
        <ul className="divide-y">
          {rows.map((r) => (
            <MeasureRow key={r.m.series} row={r} compact={compact} />
          ))}
        </ul>
        {!compact && <ProblemTrend repo={repo} />}
      </div>
      <p className={cn("max-w-3xl text-sm text-pretty text-muted-foreground")}>
        {grew !== null && grew > 0.05 && (
          <>
            The code itself grew: links between modules went from {fmt(sizeBefore!.value)} to{" "}
            {fmt(sizeNow!.value)} ({sign(grew)}
            {Math.round(Math.abs(grew) * 100)}%). Backward links and rule breaks per 1,000 lines are
            rates, so they already allow for that.{" "}
          </>
        )}
        These are stored measurements at two dates. They show what changed, not that AI caused it.{" "}
        <ComputedMark className="align-middle" />
      </p>
    </div>
  );
}
