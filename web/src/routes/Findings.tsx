import { EyeOff } from "lucide-react";
import { useSearchParams } from "react-router";
import { ComputedMark } from "../components/cx/badges";
import { FOCUS, cn } from "../components/cx/cn";
import { weightOf } from "../components/cx/finding-fix";
import { FindingCompactRow, FindingListRow } from "../components/cx/finding-list-row";
import { Eyebrow, Panel, SectionHead } from "../components/cx/primitives";
import { useTitle } from "../components/cx/use-page";
import { BATCH_LOOPS_NOTE, TYPE, fmt } from "../cx/meta";
import type { Batch, Finding, RepoBundle } from "../cx/types";
import { useRepo } from "./RepoLayout";

/** Findings below the top 10 shown before "Show all". */
const SUPPORTING_SHOWN = 25;
/** Address-bar parameters of this screen. */
const HIDE_PARAM = "hide";
const HIDE_VALUE = "legitimate-wiring";
const ALL_PARAM = "all";

const isLegitimate = (f: Finding) => f.judgement?.verdict === "legitimate_wiring";

const buttonCls = cn(
  "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors hover:bg-card",
  FOCUS,
);

/** The findings of one repository: the top 10 in stored rank order, then every other one. */
export function Findings() {
  const repo = useRepo();
  useTitle(`Findings · ${repo.name}`);
  const [params, setParams] = useSearchParams();
  const hideLegit = params.get(HIDE_PARAM) === HIDE_VALUE;
  const showAll = params.get(ALL_PARAM) === "1";
  const compareDate = repo.sponsorDate ?? repo.beforeDate;

  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value === null) next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  };

  // Hiding only removes rows from view: ranks and order stay as stored.
  const top = hideLegit ? repo.findings.filter((f) => !isLegitimate(f)) : repo.findings;
  const restAll = hideLegit ? repo.supporting.filter((f) => !isLegitimate(f)) : repo.supporting;
  const rest = showAll ? restAll : restAll.slice(0, SUPPORTING_SHOWN);
  const legitCount = [...repo.findings, ...repo.supporting].filter(isLegitimate).length;
  const groups = Array.from(new Set(repo.findings.map((f) => TYPE[f.type].group)));

  return (
    <div className="flex flex-col gap-12">
      <div className="grid gap-6 lg:grid-cols-[1fr_auto] lg:items-end">
        <div className="flex max-w-3xl flex-col gap-3">
          <Eyebrow>Findings · {repo.findings.length} ranked</Eyebrow>
          <h2 className="text-3xl font-semibold tracking-tight text-balance">
            One list, ranked by what pays back first.
          </h2>
          <p className="leading-relaxed text-muted-foreground">
            The order is arithmetic on stored numbers: how large the problem is, how far it reaches,
            how much change pressure sits on it, how firmly the rule is held and how cheap the fix
            is. No AI model changes the order. Each finding carries its own evidence and caveats.
          </p>
        </div>
        {groups.length > 0 && (
          <ul className="flex flex-wrap gap-2 font-mono text-[11px] text-muted-foreground">
            {groups.map((g) => (
              <li key={g} className="rounded-sm border px-2 py-1">
                {g}{" "}
                <span className="text-foreground">
                  {repo.findings.filter((f) => TYPE[f.type].group === g).length}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <Formula repo={repo} />

      <section className="flex flex-col gap-3" aria-labelledby="top-ten">
        <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
          <div className="flex flex-col gap-1">
            <Eyebrow>Top {repo.findings.length} · in stored rank order</Eyebrow>
            <h2 id="top-ten" className="text-xl font-semibold tracking-tight">
              What to fix first
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            <button
              type="button"
              aria-pressed={hideLegit}
              onClick={() => setParam(HIDE_PARAM, hideLegit ? null : HIDE_VALUE)}
              className={cn(
                buttonCls,
                hideLegit && "border-foreground bg-ink text-ink-foreground hover:bg-ink",
              )}
            >
              <EyeOff className="size-3.5" aria-hidden />
              Hide legitimate wiring
            </button>
            <span className="font-mono text-[11px]">
              {legitCount === 0
                ? "no finding read as legitimate wiring"
                : hideLegit
                  ? `${legitCount} hidden; ranks unchanged`
                  : `${legitCount} read as legitimate wiring`}
            </span>
          </div>
        </div>
        <BatchStrip batch={repo.batch} />
        {repo.findings.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">No finding was ranked in this run.</p>
        ) : top.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">
            Every finding in the top {repo.findings.length} is hidden by the filter.
          </p>
        ) : (
          <ol className="-mx-4 divide-y border-y">
            {top.map((f) => (
              <FindingListRow key={f.id} repoId={repo.id} f={f} sponsorDate={compareDate} />
            ))}
          </ol>
        )}
      </section>

      {repo.supporting.length > 0 && (
        <section className="flex flex-col gap-2" aria-labelledby="ranked-below">
          <SectionHead
            eyebrow={`Ranks ${repo.findings.length + 1} to ${repo.findings.length + repo.supporting.length} · every type`}
            title="Ranked below the top 10"
            id="ranked-below"
            aside={
              <span className="font-mono text-[11px]">
                {rest.length} of {restAll.length} shown
              </span>
            }
          />
          <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
            The same ranking continues here. The top 10 is limited to a few findings per type and
            per module, so some of these have a higher score than a finding above them.
          </p>
          <ol className="-mx-4 divide-y">
            {rest.map((f) => (
              <FindingCompactRow key={f.id} repoId={repo.id} f={f} />
            ))}
          </ol>
          {restAll.length > SUPPORTING_SHOWN && (
            <div className="pt-2">
              <button
                type="button"
                aria-expanded={showAll}
                onClick={() => setParam(ALL_PARAM, showAll ? null : "1")}
                className={buttonCls}
              >
                {showAll ? `Show the first ${SUPPORTING_SHOWN}` : `Show all ${restAll.length}`}
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

/** One decimal, or a dash when the weight is not stored. */
const w = (v: number | null) => (v === null ? "–" : v.toFixed(1));

const LETTERS = [
  ["S", "Size"],
  ["R", "Reach"],
  ["P", "Change pressure"],
  ["A", "Authority"],
  ["ease", "Ease"],
] as const;

function Formula({ repo }: { repo: RepoBundle }) {
  return (
    <Panel className="grid gap-4 p-5 lg:grid-cols-[auto_1fr] lg:items-center lg:gap-10">
      <div className="flex flex-col gap-1.5">
        <p className="flex items-center gap-2 font-mono text-[11px] tracking-[0.14em] text-muted-foreground uppercase">
          How the rank is computed <ComputedMark className="tracking-normal normal-case" />
        </p>
        <div className="flex flex-col gap-0.5 font-mono text-sm">
          <p>
            impact = A × ({w(weightOf(repo, "S"))}·S + {w(weightOf(repo, "R"))}·R +{" "}
            {w(weightOf(repo, "P"))}·P)
          </p>
          <p>priority = impact × ease, rounded to 2 places</p>
          <p className="text-muted-foreground">order: priority, then finding id</p>
        </div>
      </div>
      <div className="flex flex-col gap-2 text-xs text-muted-foreground">
        <dl className="flex flex-wrap gap-x-5 gap-y-1">
          {LETTERS.map(([k, label]) => (
            <div key={k} className="flex gap-1.5">
              <dt className="font-mono text-foreground">{k}</dt>
              <dd>{label}</dd>
            </div>
          ))}
        </dl>
        <p className="leading-relaxed">
          The weights are stored with the run; they are a judgement, not a standard. The top 10 then
          holds at most 3 findings of one type and 2 from one module.
        </p>
      </div>
    </Panel>
  );
}

function BatchStrip({ batch }: { batch: Batch | null }) {
  return (
    <div className="flex flex-wrap items-center gap-x-8 gap-y-2 rounded-lg bg-ink px-5 py-3 text-ink-foreground">
      <p className="font-mono text-[11px] tracking-[0.14em] uppercase opacity-60">
        Simulated fix batch
      </p>
      {batch ? (
        <>
          <dl className="flex flex-wrap gap-x-6 gap-y-1 font-mono">
            {(
              [
                ["loops", `${fmt(batch.loopsBefore)} → ${fmt(batch.loopsAfter)}`],
                ["links cut", fmt(batch.linksRemoved)],
                ["links added", fmt(batch.linksAdded)],
                ["applied", fmt(batch.fixesApplied)],
                ["skipped", fmt(batch.fixesSkipped)],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="flex items-baseline gap-2 whitespace-nowrap">
                <dt className="text-[11px] opacity-60">{k}</dt>
                <dd className="text-base font-semibold tabular">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs leading-relaxed opacity-70 lg:ml-auto lg:max-w-xs">
            Every cheap-loop fix whose own simulation succeeded with no new exception, applied
            together on a copy of the map. Nothing is applied to the code.
            {batch.newExceptions.length > 0 &&
              ` The batch creates ${fmt(batch.newExceptions.length)} new ${batch.newExceptions.length === 1 ? "exception" : "exceptions"}.`}{" "}
            {BATCH_LOOPS_NOTE}
          </p>
        </>
      ) : (
        <p className="text-sm font-semibold">Not simulated in this run.</p>
      )}
    </div>
  );
}
