import { ArrowRight, ChevronRight, EyeOff } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { FOCUS, cn } from "../components/cx/cn";
import { FindingCompactRow, FindingListRow } from "../components/cx/finding-list-row";
import { Eyebrow, SectionHead } from "../components/cx/primitives";
import { useTitle } from "../components/cx/use-page";
import { repoPath } from "../cx/address";
import { BATCH_LOOPS_NOTE, fmt } from "../cx/meta";
import type { Batch, Finding } from "../cx/types";
import { useRepo } from "./RepoLayout";

/** Findings below the top 10 shown before "Show all". */
const SUPPORTING_SHOWN = 25;
/** Address-bar parameters of this screen. */
const HIDE_PARAM = "hide";
const HIDE_VALUE = "legitimate-wiring";
const ALL_PARAM = "all";
const BELOW_PARAM = "below";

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
  const showBelow = showAll || params.get(BELOW_PARAM) === "1";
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
  const rankedCount = repo.findings.length + repo.supporting.length;

  return (
    <div className="flex flex-col gap-12">
      <div className="flex max-w-3xl flex-col gap-2">
        <h2 className="text-3xl font-semibold tracking-tight">Findings</h2>
        <p className="leading-relaxed text-muted-foreground">
          {rankedCount === 1 ? "1 finding is ranked" : `${fmt(rankedCount)} findings are ranked`},
          in an order computed from stored numbers with no AI model.
        </p>
      </div>

      <BatchStrip batch={repo.batch} />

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

      <p className="-mt-8 text-sm text-muted-foreground">
        <Link
          to={repoPath(repo.id, "trust")}
          className={cn(
            "inline-flex items-center gap-1 rounded-sm underline-offset-2 hover:text-foreground hover:underline",
            FOCUS,
          )}
        >
          How the rank is computed, under Approach
          <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      </p>

      {repo.supporting.length > 0 && (
        <section className="flex flex-col gap-2" aria-labelledby="ranked-below">
          <SectionHead
            eyebrow={`Ranks ${repo.findings.length + 1} to ${repo.findings.length + repo.supporting.length} · every type`}
            title="Ranked below the top 10"
            id="ranked-below"
            aside={
              showBelow ? (
                <span className="font-mono text-[11px]">
                  {fmt(rest.length)} of {fmt(restAll.length)} shown
                </span>
              ) : undefined
            }
          />
          {showBelow ? (
            <>
              <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
                The top 10 holds at most a few findings per type and per module, so some of these
                score higher than a finding above them.
              </p>
              <ol className="-mx-4 divide-y">
                {rest.map((f) => (
                  <FindingCompactRow key={f.id} repoId={repo.id} f={f} />
                ))}
              </ol>
              <div className="flex flex-wrap gap-2 pt-2">
                {restAll.length > SUPPORTING_SHOWN && (
                  <button
                    type="button"
                    aria-expanded={showAll}
                    onClick={() => setParam(ALL_PARAM, showAll ? null : "1")}
                    className={buttonCls}
                  >
                    {showAll
                      ? `Show the first ${SUPPORTING_SHOWN}`
                      : `Show all ${fmt(restAll.length)}`}
                  </button>
                )}
                <button
                  type="button"
                  aria-expanded
                  onClick={() => {
                    const next = new URLSearchParams(params);
                    next.delete(BELOW_PARAM);
                    next.delete(ALL_PARAM);
                    setParams(next, { replace: true });
                  }}
                  className={buttonCls}
                >
                  Hide the lower-ranked findings
                </button>
              </div>
            </>
          ) : (
            <div>
              <button
                type="button"
                aria-expanded={false}
                onClick={() => setParam(BELOW_PARAM, "1")}
                className={cn(buttonCls, "px-3 py-1.5 text-sm")}
              >
                <ChevronRight className="size-3.5" aria-hidden />
                {restAll.length === 1
                  ? "Show 1 lower-ranked finding"
                  : `Show ${fmt(restAll.length)} lower-ranked findings`}
              </button>
            </div>
          )}
        </section>
      )}
    </div>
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
                ["loops", `${fmt(batch.loopsBefore)} → ${fmt(batch.loopsAfter)}`, BATCH_LOOPS_NOTE],
                ["links cut", fmt(batch.linksRemoved), undefined],
                ["links added", fmt(batch.linksAdded), undefined],
                ["applied", fmt(batch.fixesApplied), undefined],
                ["skipped", fmt(batch.fixesSkipped), undefined],
                ...(batch.newExceptions.length > 0
                  ? ([["new exceptions", fmt(batch.newExceptions.length), undefined]] as const)
                  : []),
              ] as const
            ).map(([k, v, hint]) => (
              <div key={k} className="flex items-baseline gap-2 whitespace-nowrap" title={hint}>
                <dt className="text-[11px] opacity-60">{k}</dt>
                <dd className="text-base font-semibold tabular">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs leading-relaxed opacity-70 lg:ml-auto lg:max-w-xs">
            Every cheap-loop fix that simulated cleanly, applied together on a copy of the map, not
            to the code.
          </p>
        </>
      ) : (
        <p className="text-sm font-semibold">Not simulated in this run.</p>
      )}
    </div>
  );
}
