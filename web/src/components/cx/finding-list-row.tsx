// Rows of the findings list. The top 10 use the full row: what the finding is, a short
// excerpt of its text with where that text comes from, the simulation result, the trend and
// the stored score. The rest use a compact row. Both are links to the finding's page.
import { ArrowUpRight, Check } from "lucide-react";
import { Link } from "react-router";
import { findingPath } from "../../cx/address";
import { ACTION, TYPE, VERDICT } from "../../cx/meta";
import type { Finding } from "../../cx/types";
import { AiBadge, ComputedMark } from "./badges";
import { FOCUS, cn } from "./cn";
import { fixOf, simulationShort } from "./finding-fix";
import { TREND } from "./finding-row";
import { Sparkline, markIndex } from "./sparkline";

/** Backticks mark code names in stored text; an excerpt shows them as plain mono text. */
function Excerpt({ text, className }: { text: string; className?: string }) {
  const parts = text.split(/(`[^`]+`)/g);
  return (
    <p className={cn("line-clamp-2 leading-snug text-pretty [overflow-wrap:anywhere]", className)}>
      {parts.map((p, i) =>
        p.startsWith("`") ? (
          <span key={i} className="font-mono text-[0.9em]">
            {p.slice(1, -1)}
          </span>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </p>
  );
}

/** "Legitimate wiring" is shown as its own outlined badge; it never moves the finding. */
export function LegitimateBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-sm border border-foreground/40 px-1.5 py-0.5 font-mono text-[10px] leading-none whitespace-nowrap text-foreground",
        className,
      )}
      title="The reading of the code found the link deliberate. The finding keeps its rank."
    >
      <Check className="size-3" aria-hidden />
      {VERDICT.legitimate_wiring}
    </span>
  );
}

/** The verdict chip with its AI badge, or the computed mark when there is no AI reading. */
export function VerdictMark({ f }: { f: Finding }) {
  if (!f.judgement) return <ComputedMark />;
  return (
    <span className="inline-flex items-center gap-1.5">
      {f.judgement.verdict === "legitimate_wiring" ? (
        <LegitimateBadge />
      ) : (
        <span className="rounded-sm bg-ink px-1.5 py-0.5 font-mono text-[10px] text-ink-foreground">
          {VERDICT[f.judgement.verdict]}
        </span>
      )}
      <AiBadge />
    </span>
  );
}

export function FindingListRow({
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
  const fix = fixOf(f);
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
            <VerdictMark f={f} />
            <span
              className={cn("font-mono text-[11px]", t.cls)}
              style={t.color ? { color: t.color } : undefined}
            >
              {t.label}
            </span>
          </div>
          <p className="leading-snug font-medium text-pretty [overflow-wrap:anywhere]">{f.title}</p>
          <div className="flex min-w-0 items-start gap-1.5 text-sm text-muted-foreground">
            {f.judgement ? (
              <>
                <AiBadge className="mt-[3px] shrink-0" />
                <Excerpt text={f.judgement.claim} className="min-w-0" />
              </>
            ) : (
              <>
                <ComputedMark className="mt-[4px] shrink-0" />
                <Excerpt text={f.summary} className="min-w-0" />
              </>
            )}
          </div>
          <p className="font-mono text-[11px] text-muted-foreground">
            {fix ? <>{ACTION[fix.action]} · </> : null}
            <span className="text-foreground">{simulationShort(f)}</span>
          </p>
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

/** One line per finding below the top 10: rank, type, title, verdict and score. */
export function FindingCompactRow({ repoId, f }: { repoId: string; f: Finding }) {
  return (
    <li>
      <Link
        to={findingPath(repoId, f.slug)}
        className={cn(
          "group grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1 px-4 py-2.5 transition-colors hover:bg-card md:grid-cols-[3rem_14rem_minmax(0,1fr)_4rem]",
          FOCUS,
        )}
      >
        <span className="col-start-1 row-start-1 font-mono text-sm font-semibold text-muted-foreground/70 tabular group-hover:text-foreground">
          {f.rank}
        </span>
        <span className="col-start-2 row-start-2 truncate font-mono text-[11px] tracking-wide text-muted-foreground uppercase md:col-start-2 md:row-start-1">
          {TYPE[f.type].label}
        </span>
        <span className="col-start-2 row-start-1 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 md:col-start-3">
          <span className="min-w-0 text-sm leading-snug text-pretty [overflow-wrap:anywhere]">
            {f.title}
          </span>
          {f.judgement?.verdict === "legitimate_wiring" && (
            <span className="inline-flex items-center gap-1">
              <LegitimateBadge />
              <AiBadge />
            </span>
          )}
        </span>
        <span
          className="col-start-3 row-start-1 text-right font-mono text-xs font-semibold tabular md:col-start-4"
          title="Priority score"
        >
          {f.priority.score.toFixed(2)}
        </span>
      </Link>
    </li>
  );
}
