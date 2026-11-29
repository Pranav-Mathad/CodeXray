import { ArrowRight } from "lucide-react";
import { Link } from "react-router";
import { ComputedMark } from "../../components/cx/badges";
import { FOCUS, cn } from "../../components/cx/cn";
import { SectionHead } from "../../components/cx/primitives";
import { Sparkline, markIndex } from "../../components/cx/sparkline";
import { repoPath } from "../../cx/address";
import { STATUS, fmt, pct } from "../../cx/meta";
import type { RepoBundle, Yardstick } from "../../cx/types";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "2025-03-01" as "March 2025"; the date itself when it has no readable month. */
export function monthYear(date: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(date);
  const name = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && name ? `${name} ${m[1]}` : date;
}

/** Formats a yardstick value; both values of one yardstick share the number of decimals. */
function formatter(y: Yardstick): (v: number) => string {
  if (y.unit === "share") return (v) => pct(v);
  if (y.unit === "pairs" || y.unit === "links" || y.unit === "decisions") return (v) => fmt(v);
  const values = [y.now, y.before].filter((v): v is number => v !== null);
  const decimals = values.some((v) => v !== 0 && Math.abs(v) < 0.1) ? 3 : 2;
  return (v) => v.toFixed(decimals);
}

function YardstickCell({
  label,
  hint,
  y,
  now,
  compareDate,
}: {
  label: string;
  hint: string;
  y: Yardstick;
  now: number;
  compareDate: string;
}) {
  const f = formatter(y);
  const change =
    y.before === null ? null : now > y.before ? "up" : now < y.before ? "down" : "same";
  return (
    <div className="flex min-w-0 flex-col gap-2 bg-background p-4">
      <dt className="text-sm font-medium">{label}</dt>
      <dd className="flex items-end justify-between gap-3">
        <span className="flex flex-col gap-0.5">
          <span className="font-mono text-2xl font-semibold tabular">{f(now)}</span>
          {y.before !== null && (
            <span
              title={`Value at ${compareDate}`}
              className={cn(
                "font-mono text-[11px] tabular",
                change === "up" ? "text-accent" : "text-muted-foreground",
              )}
              style={change === "down" ? { color: STATUS.holding.color } : undefined}
            >
              {change === "up" ? "▲ " : change === "down" ? "▼ " : ""}
              {change === "same" ? "unchanged from" : "from"} {f(y.before)}
            </span>
          )}
        </span>
        <Sparkline
          values={y.series.map((p) => p.value)}
          mark={markIndex(
            y.series.map((p) => p.date),
            compareDate,
          )}
          width={84}
          height={22}
          color={change === "up" ? "var(--accent)" : "var(--primary)"}
          label={`${label} at each snapshot, ${y.series[0]?.date ?? ""} to ${y.series.at(-1)?.date ?? ""}`}
        />
      </dd>
      <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>
    </div>
  );
}

/** The three yardsticks at the end snapshot against the comparison date. */
export function BeforeAfter({ repo, compareDate }: { repo: RepoBundle; compareDate: string }) {
  const y = repo.yardsticks;
  const rows = [
    {
      label: "Backward links",
      hint: "Share of links between modules that point backwards, from shared code up to the features that use it.",
      y: y.againstGrainShare,
    },
    {
      label: "Two-way dependencies",
      hint: "Pairs of modules that use each other, so neither can be changed or tested alone.",
      y: y.twoWayPairs,
    },
    {
      label: "Rule breaks per 1,000 lines",
      hint: "Code that goes against a recorded decision, per 1,000 lines of code.",
      y: y.perKloc,
    },
  ].flatMap((r) => (r.y.now === null ? [] : [{ ...r, now: r.y.now }]));

  return (
    <section className="flex flex-col gap-4" aria-labelledby="before-after">
      <SectionHead
        title={`Before and after ${monthYear(compareDate)}`}
        id="before-after"
        aside={
          <Link
            to={repoPath(repo.id, "change")}
            className={cn(
              "inline-flex items-center gap-1 rounded-sm text-foreground hover:underline",
              FOCUS,
            )}
          >
            Full comparison <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        }
      />
      <p className="flex max-w-3xl flex-wrap items-center gap-x-2 text-sm leading-relaxed text-muted-foreground">
        <span>
          {repo.adoptionDate ? (
            <>
              The team adopted AI coding tools around{" "}
              <span className="font-mono text-foreground">{repo.adoptionDate.slice(0, 7)}</span>
              .{" "}
            </>
          ) : (
            <>No adoption date of AI coding tools was detected in this run. </>
          )}
          Each value is at the end snapshot, with its value at{" "}
          <span className="font-mono text-foreground">{compareDate.slice(0, 7)}</span> below it.
        </span>
        <ComputedMark />
      </p>
      {rows.length > 0 && (
        <dl
          className={cn(
            "grid grid-cols-1 gap-px overflow-hidden rounded-lg border bg-border",
            rows.length === 3 ? "md:grid-cols-3" : rows.length === 2 && "md:grid-cols-2",
          )}
        >
          {rows.map((r) => (
            <YardstickCell
              key={r.label}
              label={r.label}
              hint={r.hint}
              y={r.y}
              now={r.now}
              compareDate={compareDate}
            />
          ))}
        </dl>
      )}
    </section>
  );
}
