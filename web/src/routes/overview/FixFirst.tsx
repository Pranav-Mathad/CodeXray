import { ArrowRight, ArrowUpRight } from "lucide-react";
import { Link } from "react-router";
import { AiBadge, ComputedMark } from "../../components/cx/badges";
import { FOCUS, cn } from "../../components/cx/cn";
import { allFindings, fixOf } from "../../components/cx/finding-fix";
import { TREND } from "../../components/cx/finding-row";
import { SectionHead } from "../../components/cx/primitives";
import { Sparkline, markIndex } from "../../components/cx/sparkline";
import { findingPath, mapPath, repoPath } from "../../cx/address";
import { BATCH_LOOPS_NOTE, NO_FIX_TEXT, TYPE, VERDICT, fmt, pct } from "../../cx/meta";
import type { Batch, Fact, Finding, RepoBundle } from "../../cx/types";

/** How many findings the overview lists before linking to all of them. */
const SHOWN = 5;
/** How many stored facts one row shows. */
const FACTS_SHOWN = 4;
/** Longer text facts (paths, function lists) are left to the finding page. */
const SHORT_TEXT = 40;

const linkCls = cn(
  "inline-flex items-center gap-1 rounded-sm text-foreground hover:underline",
  FOCUS,
);

/** Readable names for the stored fact keys; an unknown key falls back to its own words. */
const FACT_LABEL: Record<string, string> = {
  direct_users: "Direct users",
  changes_12m: "Changes in 12 months",
  reach: "Reach",
  pressure: "Change pressure",
  weak_links: "Weak direction",
  strong_links: "Strong direction",
  symbol: "Symbol",
  shared_commits: "Shared commits",
  shared_share: "Changed together",
  changes_a: "Changes, first file",
  changes_b: "Changes, second file",
  violating_links: "Links against the decision",
  reverse_links: "Links the other way",
  files: "Files",
  lines: "Lines",
  branches: "Branches",
  score: "Changes × branches",
  dependencies: "Project files used",
  longest_functions: "Longest functions",
  top_functions: "Most branched",
  feature_links: "Links to features",
  instability: "Instability",
  modules_total: "Modules",
  other_modules_in_area: "Other modules in its area",
  user_modules: "Modules using it",
  user_modules_in_area: "Users in its area",
};

/** Hover text for the facts whose short label needs a word more. */
const FACT_HINT: Record<string, string> = {
  reach: "Files that use the affected code directly or at one remove",
  pressure: "Changes to the affected code in the last 12 months",
  instability: "Outgoing links divided by all links of the module",
  shared_share: "Share of their changes made in the same commits",
};

/** Facts stored as a share between 0 and 1. */
const SHARE_FACTS = new Set(["shared_share"]);

function factLabel(key: string): string {
  const known = FACT_LABEL[key];
  if (known) return known;
  const words = key.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function hasValue(x: Fact): boolean {
  const v = x.value as unknown;
  return v !== null && v !== undefined && !(typeof v === "string" && v.trim() === "");
}

/**
 * Up to four stored facts for a list row: numbers first, in stored order, then short text.
 * Change pressure is left out when it repeats the stored count of changes.
 */
function rowFacts(f: Finding): Fact[] {
  const usable = f.facts.filter(hasValue);
  const changes = usable.find((x) => x.key === "changes_12m");
  const kept = usable.filter(
    (x) => !(x.key === "pressure" && changes !== undefined && changes.value === x.value),
  );
  const numbers = kept.filter((x) => typeof x.value !== "string");
  const texts = kept.filter((x) => typeof x.value === "string" && x.value.length <= SHORT_TEXT);
  return [...numbers, ...texts].slice(0, FACTS_SHOWN);
}

/** The value as the row shows it, with the unit when the label does not already name it. */
function factText(x: Fact): string {
  const v = x.value;
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "string") return v;
  if (SHARE_FACTS.has(x.key)) return pct(v, 0);
  const num = Number.isInteger(v) ? fmt(v) : String(v);
  const unit = x.unit;
  if (!unit) return num;
  const root = unit.replace(/s$/, "").toLowerCase();
  if (factLabel(x.key).toLowerCase().includes(root)) return num;
  return `${num} ${v === 1 && unit.length > 1 && unit.endsWith("s") ? unit.slice(0, -1) : unit}`;
}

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

function Row({ repoId, f, compareDate }: { repoId: string; f: Finding; compareDate: string }) {
  const t = TREND[f.trend.status];
  const ts = trendStyle(f);
  const series = f.trend.series;
  const facts = rowFacts(f);
  const fix = fixOf(f);
  return (
    <li>
      <Link
        to={findingPath(repoId, f.slug)}
        className={cn(
          "group grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3 gap-y-2 px-4 py-4 transition-colors hover:bg-card md:grid-cols-[2rem_minmax(0,1fr)_8.5rem_1rem] md:gap-x-5",
          FOCUS,
        )}
      >
        <span className="pt-0.5 font-mono text-xl leading-none font-semibold text-muted-foreground/60 tabular group-hover:text-foreground">
          {f.rank}
        </span>
        <div className="flex min-w-0 flex-col gap-1.5">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span className="font-medium text-foreground/80">{TYPE[f.type].label}</span>
            {f.judgement && (
              <span className="inline-flex items-center gap-1.5">
                <span className="rounded-sm bg-ink px-1.5 py-0.5 font-mono text-[10px] text-ink-foreground">
                  {VERDICT[f.judgement.verdict]}
                </span>
                <AiBadge />
              </span>
            )}
            <ComputedMark />
          </p>
          <p className="leading-snug font-medium text-pretty [overflow-wrap:anywhere]">{f.title}</p>
          {facts.length > 0 && (
            <dl className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs">
              {facts.map((x) => (
                <div
                  key={x.key}
                  className="flex min-w-0 items-baseline gap-1.5"
                  title={FACT_HINT[x.key]}
                >
                  <dt className="text-muted-foreground">{factLabel(x.key)}</dt>
                  <dd className="font-mono font-semibold tabular [overflow-wrap:anywhere]">
                    {factText(x)}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          <p className="text-xs leading-relaxed text-pretty text-muted-foreground">
            {TYPE[f.type].why}
          </p>
          <p className="flex min-w-0 items-center gap-1.5 text-xs">
            <span className="shrink-0 text-muted-foreground">Fix</span>
            {fix ? (
              <>
                <span className="min-w-0 truncate" title={fix.text}>
                  {fix.text}
                </span>
                {fix.source === "ai" ? (
                  <AiBadge className="shrink-0" />
                ) : (
                  <ComputedMark className="shrink-0" />
                )}
              </>
            ) : (
              <span className="text-muted-foreground">{NO_FIX_TEXT}</span>
            )}
          </p>
        </div>
        <div className="col-start-2 flex items-center gap-3 md:col-start-auto md:flex-col md:items-end md:gap-1 md:pt-0.5">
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

/** One line for the simulated fix batch, linking to the Map after the batch. */
function BatchLine({ repoId, batch }: { repoId: string; batch: Batch }) {
  const n = batch.fixesApplied;
  const loops =
    batch.loopsAfter === batch.loopsBefore
      ? `module loops stay at ${fmt(batch.loopsBefore)}`
      : `module loops go from ${fmt(batch.loopsBefore)} to ${fmt(batch.loopsAfter)}`;
  const created = batch.newExceptions.length;
  return (
    <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t px-4 pt-3 text-sm text-muted-foreground">
      <span title={BATCH_LOOPS_NOTE}>
        <span className="text-foreground">Simulated fix batch:</span> with{" "}
        <span className="font-mono text-foreground tabular">{fmt(n)}</span>{" "}
        {n === 1 ? "fix" : "fixes"} applied together on a copy of the module map, {loops}
        {created > 0 &&
          `, and ${fmt(created)} new ${created === 1 ? "exception" : "exceptions"} appear`}
        . Nothing is applied to the code. <ComputedMark className="align-middle" />
      </span>
      <Link to={mapPath(repoId, { view: "after" })} className={linkCls}>
        See it on the map <ArrowRight className="size-3.5" aria-hidden />
      </Link>
    </p>
  );
}

/** The top findings, each with its facts, why it matters and its proposed fix. */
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
      {repo.batch && <BatchLine repoId={repo.id} batch={repo.batch} />}
    </section>
  );
}
