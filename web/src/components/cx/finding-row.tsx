import { ArrowUpRight } from "lucide-react";
import { Link } from "react-router";
import { findingPath } from "../../cx/address";
import { STATUS, TYPE, VERDICT } from "../../cx/meta";
import type { Finding } from "../../cx/types";
import { AiBadge, ComputedMark } from "./badges";
import { FOCUS, cn } from "./cn";
import { Sparkline, markIndex } from "./sparkline";

export const TREND: Record<
  Finding["trend"]["status"],
  { label: string; cls: string; color?: string }
> = {
  new_since_2025_03: { label: "new since Mar 2025", cls: "text-accent" },
  worse: { label: "getting worse", cls: "text-accent" },
  better: { label: "improving", cls: "", color: STATUS.holding.color },
  unchanged: { label: "unchanged", cls: "text-muted-foreground" },
};

/**
 * One ranked finding as a link to its detail page. The verdict chip appears only for an AI
 * judgement and carries the AI badge; without one the row is marked computed.
 */
export function FindingRow({
  repoId,
  f,
  sponsorDate,
}: {
  repoId: string;
  f: Finding;
  /** The date marked on the trend sparkline. */
  sponsorDate: string | null;
}) {
  const t = TREND[f.trend.status];
  const series = f.trend.series;
  return (
    <li>
      <Link
        to={findingPath(repoId, f.slug)}
        className={cn(
          "group grid grid-cols-[2.5rem_1fr] gap-x-4 gap-y-2 px-4 py-4 transition-colors hover:bg-card md:grid-cols-[2.5rem_1fr_9rem_7.5rem_1.25rem] md:items-center",
          FOCUS,
        )}
      >
        <span className="font-mono text-2xl leading-none font-semibold text-muted-foreground/60 tabular group-hover:text-foreground">
          {f.rank}
        </span>
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono tracking-wide text-muted-foreground uppercase">
              {TYPE[f.type].label}
            </span>
            {f.judgement ? (
              <span className="inline-flex items-center gap-1.5">
                <span className="rounded-sm bg-ink px-1.5 py-0.5 font-mono text-[10px] text-ink-foreground">
                  {VERDICT[f.judgement.verdict]}
                </span>
                <AiBadge />
              </span>
            ) : (
              <ComputedMark />
            )}
            <span
              className={cn("font-mono text-[11px]", t.cls)}
              style={t.color ? { color: t.color } : undefined}
            >
              {t.label}
            </span>
          </div>
          <p className="leading-snug font-medium text-pretty">{f.title}</p>
        </div>
        <div className="col-start-2 flex items-center gap-3 md:col-start-auto">
          <Sparkline
            values={series.map((p) => p.value)}
            mark={markIndex(
              series.map((p) => p.date),
              sponsorDate,
            )}
            width={96}
            height={24}
            color="var(--accent)"
            label={`Trend for finding ${f.rank}`}
          />
        </div>
        <div className="col-start-2 flex items-center gap-2 md:col-start-auto md:justify-end">
          <div className="h-1.5 w-16 overflow-hidden rounded-full bg-muted" aria-hidden>
            <div
              className="h-full rounded-full bg-foreground"
              style={{ width: `${Math.max(0, Math.min(1, f.priority.score)) * 100}%` }}
            />
          </div>
          <span className="font-mono text-sm font-semibold tabular" title="Priority score">
            {f.priority.score.toFixed(2)}
          </span>
        </div>
        <ArrowUpRight
          className="hidden size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground md:block"
          aria-hidden
        />
      </Link>
    </li>
  );
}
