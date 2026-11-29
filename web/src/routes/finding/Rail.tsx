// The side rail of a finding page: close-up, priority with its formula, the finding over
// time with where its lines came from, and the decision it breaks. The stored facts, shown
// at the top of the main column, are defined here too.
import { ChevronRight } from "lucide-react";
import { Link } from "react-router";
import { ComputedMark } from "../../components/cx/badges";
import { FOCUS, cn } from "../../components/cx/cn";
import { Closeup, CloseupLegend } from "../../components/cx/closeup";
import { weightOf } from "../../components/cx/finding-fix";
import { Panel, StatusPill } from "../../components/cx/primitives";
import { Sparkline, markIndex } from "../../components/cx/sparkline";
import { repoPath } from "../../cx/address";
import { FACT_LABEL, FACT_SHARE, STATUS, fmt, pct } from "../../cx/meta";
import type { Decision, Fact, Finding, RepoBundle } from "../../cx/types";

const PRIORITY: ["S" | "R" | "P" | "A" | "ease", string, string][] = [
  ["S", "Size", "Size of the breach, as a percentile within the finding type"],
  ["R", "Reach", "How much code depends on it, as a percentile"],
  ["P", "Change pressure", "Changes to the affected code in 12 months, as a percentile"],
  ["A", "Authority", "How firmly the rule is held; 0.8 for pressure points"],
  ["ease", "Ease", "How cheap the fix is: 1.0 for 1 to 3 places, less for more"],
];

const panelHead = "text-xs font-medium";

export function CloseupPanel({ repo, f }: { repo: RepoBundle; f: Finding }) {
  return (
    <Panel className="flex flex-col gap-3 p-4">
      <p className={panelHead}>Close-up</p>
      <Closeup repo={repo} finding={f} />
      {f.layout && f.layout.length > 0 && (
        <>
          <CloseupLegend partners={f.type === "hidden_partners"} />
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Numbers count the links between modules; only links that touch this finding&rsquo;s
            modules are drawn.
          </p>
        </>
      )}
    </Panel>
  );
}

export function PriorityPanel({ repo, f }: { repo: RepoBundle; f: Finding }) {
  const p = f.priority;
  const ws = weightOf(repo, "S");
  const wr = weightOf(repo, "R");
  const wp = weightOf(repo, "P");
  const impact =
    ws !== null && wr !== null && wp !== null ? p.A * (ws * p.S + wr * p.R + wp * p.P) : null;
  const n2 = (v: number) => v.toFixed(2);
  const w1 = (v: number | null) => (v === null ? "–" : v.toFixed(1));
  return (
    <Panel className="flex flex-col gap-3 p-4">
      <div className="flex items-baseline justify-between">
        <p className={panelHead}>Priority</p>
        <p className="font-mono text-2xl font-semibold tabular" title="Stored priority score">
          {p.score.toFixed(2)}
        </p>
      </div>
      <ul className="flex flex-col gap-2.5">
        {PRIORITY.map(([k, label, hint]) => (
          <li
            key={k}
            className="grid grid-cols-[7.5rem_1fr_2.5rem] items-center gap-2"
            title={hint}
          >
            <span className="text-xs text-muted-foreground">
              {label} <span className="font-mono">({k === "ease" ? "ease" : k})</span>
            </span>
            <span className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
              <span
                className="block h-full rounded-full bg-foreground"
                style={{ width: `${Math.max(0, Math.min(1, p[k])) * 100}%` }}
              />
            </span>
            <span className="text-right font-mono text-xs tabular">{n2(p[k])}</span>
          </li>
        ))}
      </ul>
      <details className="group border-t pt-3">
        <summary
          className={cn(
            "flex cursor-pointer list-none items-center gap-1.5 rounded-sm text-xs font-medium [&::-webkit-details-marker]:hidden",
            FOCUS,
          )}
        >
          <ChevronRight
            className="size-3.5 text-muted-foreground transition-transform group-open:rotate-90"
            aria-hidden
          />
          How this score is computed
        </summary>
        <div className="mt-2 flex flex-col gap-1 font-mono text-[11px] leading-relaxed text-muted-foreground">
          <p>
            impact = A × ({w1(ws)}·S + {w1(wr)}·R + {w1(wp)}·P)
          </p>
          {impact !== null && (
            <p className="text-foreground">
              = {n2(p.A)} × ({w1(ws)}·{n2(p.S)} + {w1(wr)}·{n2(p.R)} + {w1(wp)}·{n2(p.P)}) ={" "}
              {impact.toFixed(3)}
            </p>
          )}
          <p>
            priority = impact × ease
            {impact !== null && (
              <span className="text-foreground">
                {" "}
                = {impact.toFixed(3)} × {n2(p.ease)} → {p.score.toFixed(2)}
              </span>
            )}
          </p>
          <p className="flex items-center gap-2">
            Weights from the run; order by priority, then finding id. <ComputedMark />
          </p>
        </div>
      </details>
    </Panel>
  );
}

export function TrendPanel({ repo, f }: { repo: RepoBundle; f: Finding }) {
  const series = f.trend.series;
  const values = series.map((s) => s.value);
  const compareDate = repo.sponsorDate ?? repo.beforeDate;
  const first = values.find((v) => v > 0) ?? values[0];
  const last = values.at(-1);
  return (
    <Panel className="flex flex-col gap-3 p-4">
      <div className="flex items-baseline justify-between">
        <p className={panelHead}>Over time</p>
        {first !== undefined && last !== undefined && (
          <p className="font-mono text-xs text-muted-foreground">
            {fmt(first)} → <span className="font-semibold text-foreground">{fmt(last)}</span>
          </p>
        )}
      </div>
      {values.length >= 2 ? (
        <Sparkline
          values={values}
          mark={markIndex(
            series.map((s) => s.date),
            compareDate,
          )}
          width={300}
          height={64}
          area
          color="var(--accent)"
          label={`Size of finding ${f.rank} at each snapshot`}
          className="w-full"
        />
      ) : (
        <p className="text-xs text-muted-foreground">
          {values.length === 1 ? "One snapshot only." : "No series is stored for this finding."}
        </p>
      )}
      <div className="flex justify-between gap-2 font-mono text-[10px] text-muted-foreground">
        <span>{series[0]?.date.slice(0, 7) ?? ""}</span>
        <span>first seen {f.trend.firstSeen.slice(0, 7)}</span>
        <span>{series.at(-1)?.date.slice(0, 7) ?? ""}</span>
      </div>
      <p className="flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground">
        <span
          className="inline-block h-3 border-l border-dashed border-foreground/40"
          aria-hidden
        />
        dashed line: {compareDate.slice(0, 7)}
      </p>
      <dl className="grid grid-cols-2 gap-3 border-t pt-3 font-mono text-xs">
        <div className="flex flex-col gap-0.5">
          <dt className="text-[10px] text-muted-foreground">lines after 2025-03</dt>
          <dd className="font-semibold tabular">{pct(f.origin.linesAfter, 0)}</dd>
        </div>
        <div className="flex flex-col gap-0.5">
          <dt className="text-[10px] text-muted-foreground">AI-marked lines, a lower bound</dt>
          <dd className="font-semibold tabular">{pct(f.origin.linesAiMarked, 0)}</dd>
        </div>
      </dl>
      <p className="text-[11px] leading-relaxed text-muted-foreground" title={f.origin.note}>
        The AI share counts explicit markers only, so it is a lower bound, and lines without a
        marker carry no AI signal. <ComputedMark className="align-middle" />
      </p>
    </Panel>
  );
}

/** A stored fact has a value worth showing: not empty, not a number that failed to compute. */
function hasValue(x: Fact): boolean {
  const v = x.value as Fact["value"] | null | undefined;
  if (v === null || v === undefined) return false;
  if (typeof v === "string") return v.trim().length > 0;
  if (typeof v === "number") return Number.isFinite(v);
  return true;
}

function factValue(x: Fact): string {
  const v = x.value;
  if (typeof v === "number") return FACT_SHARE.has(x.key) ? pct(v, 0) : fmt(v);
  if (typeof v === "boolean") return v ? "yes" : "no";
  return v;
}

/** Grammar only: a plural unit after the number 1 reads singular ("1 link"); the stored unit is unchanged. */
function factUnit(v: number | string | boolean, unit: string): string {
  return v === 1 && unit.length > 1 && unit.endsWith("s") ? unit.slice(0, -1) : unit;
}

const factLabel = (key: string) => {
  const label = FACT_LABEL[key] ?? key.replace(/_/g, " ");
  return label.charAt(0).toUpperCase() + label.slice(1);
};

/** The finding's stored facts with readable labels and units; facts with no value are left out. */
export function FactsPanel({ f }: { f: Finding }) {
  // Counts first, in stored order, then names and lists, which take a full row each.
  const present = f.facts.filter(hasValue);
  const facts = [
    ...present.filter((x) => typeof x.value !== "string"),
    ...present.filter((x) => typeof x.value === "string"),
  ];
  const lq = f.linkQuality;
  return (
    <section className="flex flex-col gap-3" aria-labelledby="facts">
      <div className="flex items-baseline gap-2">
        <h3 id="facts" className="text-lg font-semibold tracking-tight">
          Facts
        </h3>
        <ComputedMark />
      </div>
      {facts.length === 0 && !lq ? (
        <p className="text-sm text-muted-foreground">This finding stores no fact.</p>
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card px-4">
          <dl className="-mt-px grid gap-x-8 sm:grid-cols-2">
            {facts.map((x) => (
              <div
                key={x.key}
                className={cn(
                  "flex items-baseline justify-between gap-4 border-t py-2 text-sm",
                  typeof x.value === "string" && "sm:col-span-2",
                )}
                title={`Stored as ${x.key}, from ${x.source}`}
              >
                <dt className="min-w-0 text-muted-foreground">{factLabel(x.key)}</dt>
                <dd
                  className={cn(
                    "min-w-0 text-right font-mono font-semibold tabular [overflow-wrap:anywhere]",
                    typeof x.value !== "string" && "shrink-0 whitespace-nowrap",
                  )}
                >
                  {factValue(x)}
                  {x.unit && typeof x.value !== "string" && (
                    <span className="font-normal text-muted-foreground">
                      {" "}
                      {factUnit(x.value, x.unit)}
                    </span>
                  )}
                </dd>
              </div>
            ))}
            {lq && (
              <div className="flex items-baseline justify-between gap-4 border-t py-2 text-sm">
                <dt className="min-w-0 text-muted-foreground">Links found by</dt>
                <dd className="min-w-0 text-right font-mono font-semibold [overflow-wrap:anywhere]">
                  {lq.how}
                  {lq.agreement !== null && (
                    <span className="font-normal text-muted-foreground">
                      {" "}
                      · {pct(lq.agreement, 0)} agreement
                    </span>
                  )}
                </dd>
              </div>
            )}
          </dl>
        </div>
      )}
    </section>
  );
}

export function DecisionCard({ repo, decision }: { repo: RepoBundle; decision: Decision }) {
  return (
    <Link
      to={repoPath(repo.id, "decisions")}
      className={cn(
        "group flex flex-col gap-2 rounded-lg border bg-card p-4 hover:border-foreground/30",
        FOCUS,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <p className={panelHead}>Breaks decision</p>
        <StatusPill status={decision.status} />
      </div>
      <p className="text-sm text-pretty">{decision.statement}</p>
      <p className="font-mono text-[11px] text-muted-foreground [overflow-wrap:anywhere]">
        {decision.id} ·{" "}
        <span style={{ color: STATUS[decision.status].color }}>{pct(decision.conformance)}</span>{" "}
        conformance
      </p>
    </Link>
  );
}
