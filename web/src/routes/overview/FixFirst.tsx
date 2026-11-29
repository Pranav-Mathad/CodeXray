import { ArrowRight, ArrowUpRight } from "lucide-react";
import { Link } from "react-router";
import { AiBadge } from "../../components/cx/badges";
import { FOCUS, cn } from "../../components/cx/cn";
import { allFindings } from "../../components/cx/finding-fix";
import { TREND } from "../../components/cx/finding-row";
import { SectionHead } from "../../components/cx/primitives";
import { Sparkline, markIndex } from "../../components/cx/sparkline";
import { findingPath, repoPath } from "../../cx/address";
import { TYPE, VERDICT, fmt } from "../../cx/meta";
import type { Finding, RepoBundle } from "../../cx/types";

/** How many findings the overview lists before linking to all of them. */
const SHOWN = 5;

const linkCls = cn(
  "inline-flex items-center gap-1 rounded-sm text-foreground hover:underline",
  FOCUS,
);

/** Vermilion is kept for code that goes against a decision; other findings use plain ink. */
function trendStyle(f: Finding): { className: string; color?: string; line: string } {
  const t = TREND[f.trend.status];
  const against = TYPE[f.type].group === "Decision exception";
  const className =
    !against && t.cls === "text-accent" ? "text-foreground" : t.cls || "text-muted-foreground";
  return {
    className,
    color: t.color,
    line: against ? "var(--accent)" : "var(--foreground)",
  };
}

/** One finding: rank, the stored headline, why it matters, and where it is heading. */
function Row({ repoId, f, compareDate }: { repoId: string; f: Finding; compareDate: string }) {
  const t = TREND[f.trend.status];
  const ts = trendStyle(f);
  const series = f.trend.series;
  return (
    <li>
      <Link
        to={findingPath(repoId, f.slug)}
        className={cn(
          "group grid grid-cols-[2rem_minmax(0,1fr)] items-start gap-x-4 gap-y-2 px-4 py-4 transition-colors hover:bg-card md:grid-cols-[2.5rem_minmax(0,1fr)_8rem_1rem] md:gap-x-6",
          FOCUS,
        )}
      >
        <span className="font-mono text-2xl leading-none font-semibold text-muted-foreground/50 tabular group-hover:text-foreground">
          {f.rank}
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-[1.0625rem] leading-snug font-medium text-pretty [overflow-wrap:anywhere]">
            {f.title}
          </p>
          <p className="text-sm text-pretty text-muted-foreground">
            <span className="text-foreground/80">{TYPE[f.type].label}.</span> {TYPE[f.type].why}
            {f.judgement && (
              <span className="ml-2 inline-flex items-center gap-1.5 align-middle">
                <span className="rounded-sm bg-ink px-1.5 py-0.5 font-mono text-[10px] text-ink-foreground">
                  {VERDICT[f.judgement.verdict]}
                </span>
                <AiBadge />
              </span>
            )}
          </p>
        </div>
        <div className="col-start-2 flex items-center gap-3 md:col-start-auto md:flex-col md:items-end md:gap-1">
          <Sparkline
            values={series.map((p) => p.value)}
            mark={markIndex(
              series.map((p) => p.date),
              compareDate,
            )}
            width={96}
            height={24}
            color={ts.line}
            label={`Trend for finding ${f.rank}`}
          />
          <span
            className={cn("font-mono text-[11px]", ts.className)}
            style={ts.color ? { color: ts.color } : undefined}
          >
            {t.label}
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

/** The top findings, ranked. Facts, evidence and the proposed fix are on each finding's page. */
export function FixFirst({ repo, compareDate }: { repo: RepoBundle; compareDate: string }) {
  const total = allFindings(repo).length;
  return (
    <section className="flex flex-col gap-2" aria-labelledby="top-findings">
      <SectionHead
        title="What to fix first"
        id="top-findings"
        aside={
          total > 0 && (
            <Link to={repoPath(repo.id, "findings")} className={linkCls}>
              All {fmt(total)} {total === 1 ? "finding" : "findings"}{" "}
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          )
        }
      />
      {repo.findings.length === 0 ? (
        <p className="py-4 text-sm text-muted-foreground">No finding was ranked in this run.</p>
      ) : (
        <ol className="-mx-4 divide-y">
          {repo.findings.slice(0, SHOWN).map((f) => (
            <Row key={f.id} repoId={repo.id} f={f} compareDate={compareDate} />
          ))}
        </ol>
      )}
    </section>
  );
}
