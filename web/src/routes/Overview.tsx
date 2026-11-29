import { ArrowRight } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";
import { ComputedMark } from "../components/cx/badges";
import { FOCUS, cn } from "../components/cx/cn";
import { SectionHead, StatusDot, StatusPill } from "../components/cx/primitives";
import { Sparkline, markIndex } from "../components/cx/sparkline";
import { useTitle } from "../components/cx/use-page";
import { repoPath } from "../cx/address";
import { STATUS, STATUS_ORDER, pct, statusCounts } from "../cx/meta";
import type { RepoBundle, Status } from "../cx/types";
import { BeforeAfter } from "./overview/BeforeAfter";
import { FixFirst } from "./overview/FixFirst";
import { Structure } from "./overview/Structure";
import { TrustStrip } from "./overview/TrustStrip";
import { useRepo } from "./RepoLayout";

/** How many "what holds" cards the overview shows before linking to all decisions. */
const HEALTHY_SHOWN = 3;
/** How many decisions the overview lists before linking to the Decisions tab. */
const DECISIONS_SHOWN = 5;
/** The statuses that count as not holding in the verdict sentence, worst first. */
const NOT_HOLDING: Status[] = ["broken", "slipping", "spreading"];

const linkCls = cn(
  "inline-flex items-center gap-1 rounded-sm text-foreground hover:underline",
  FOCUS,
);

export function Overview() {
  const repo = useRepo();
  useTitle(`Overview · ${repo.name}`);
  const compareDate = repo.sponsorDate ?? repo.beforeDate;

  return (
    <div className="flex flex-col gap-14">
      <FixFirst repo={repo} compareDate={compareDate} />
      <Structure repo={repo} />
      <BeforeAfter repo={repo} compareDate={compareDate} />
      <DecisionList repo={repo} compareDate={compareDate} />
      <TrustStrip repo={repo} />
    </div>
  );
}

// ---- verdict ----------------------------------------------------------------------------

/** "a", "a and b", "a, b and c". */
function joined(items: ReactNode[]): ReactNode {
  return items.map((item, i) => (
    <Fragment key={i}>
      {item}
      {i < items.length - 2 ? ", " : i === items.length - 2 ? " and " : ""}
    </Fragment>
  ));
}

/** The verdict of the overview, from the decisions' statuses at the end snapshot. */
export function VerdictSentence({
  counts,
  total,
}: {
  counts: Record<Status, number>;
  total: number;
}) {
  if (total === 0) return <>No decision could be checked in this run.</>;
  const failing = NOT_HOLDING.filter((s) => counts[s] > 0);
  const holding = counts.holding + counts.mostly_holding;
  if (failing.length === 0) {
    return counts.mostly_holding > 0 ? (
      <>
        All {total} checked {total === 1 ? "decision is" : "decisions are"} holding or mostly
        holding.
      </>
    ) : (
      <>
        {total === 1 ? "The one checked decision is" : `All ${total} checked decisions are`}{" "}
        holding.
      </>
    );
  }
  return (
    <>
      {joined(
        failing.map((s) => (
          <span key={s} style={{ color: STATUS[s].color }}>
            {counts[s]} {STATUS[s].label.toLowerCase()}
          </span>
        )),
      )}
      <span className="text-muted-foreground">
        {" — "}
        {holding} of {total} still holding.
      </span>
    </>
  );
}

// ---- decisions ---------------------------------------------------------------------------

/** The status bar and its legend, from the decisions' statuses at the end snapshot. */
function StatusBar({ counts, total }: { counts: Record<Status, number>; total: number }) {
  return (
    <div className="flex flex-col gap-2">
      <div
        className="flex h-2 overflow-hidden rounded-full bg-muted"
        role="img"
        aria-label={STATUS_ORDER.map((s) => `${counts[s]} ${STATUS[s].label.toLowerCase()}`).join(
          ", ",
        )}
      >
        {STATUS_ORDER.map(
          (s) =>
            counts[s] > 0 && (
              <div
                key={s}
                style={{ width: `${(counts[s] / total) * 100}%`, background: STATUS[s].color }}
                className="border-r-2 border-background last:border-r-0"
              />
            ),
        )}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {STATUS_ORDER.map((s) => (
          <li key={s} className="flex items-center gap-1.5" title={STATUS[s].hint}>
            <StatusDot status={s} />
            {STATUS[s].label} <span className="font-mono text-foreground tabular">{counts[s]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The verdict, the decisions furthest from holding, then what holds. */
function DecisionList({ repo, compareDate }: { repo: RepoBundle; compareDate: string }) {
  const counts = statusCounts(repo.decisions);
  const total = repo.decisions.length;
  const shown = [...repo.decisions]
    .sort(
      (a, b) =>
        STATUS[a.status].order - STATUS[b.status].order ||
        a.conformance - b.conformance ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
    .slice(0, DECISIONS_SHOWN);
  return (
    <section className="flex min-w-0 flex-col gap-4" aria-labelledby="overview-decisions">
      <SectionHead
        title="Decisions the code is meant to keep"
        id="overview-decisions"
        aside={
          total > 0 && (
            <Link to={repoPath(repo.id, "decisions")} className={linkCls}>
              All {total} {total === 1 ? "decision" : "decisions"}{" "}
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          )
        }
      />
      <p className="text-lg leading-snug font-semibold text-balance">
        <VerdictSentence counts={counts} total={total} />
      </p>
      {total > 0 && <StatusBar counts={counts} total={total} />}
      {shown.length > 0 && (
        <ul className="flex flex-col divide-y border-t">
          {shown.map((d) => {
            const values = d.series.map((s) => s.conformance);
            const lo = Math.min(0.75, ...values);
            return (
              <li
                key={d.id}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-3 sm:grid-cols-[7.5rem_minmax(0,1fr)_auto_auto]"
              >
                <span className="order-3 sm:order-none">
                  <StatusPill status={d.status} />
                </span>
                <p className="text-sm leading-snug text-pretty [overflow-wrap:anywhere]">
                  {d.statement}
                </p>
                <span className="hidden w-[72px] sm:block">
                  <Sparkline
                    values={values}
                    mark={markIndex(
                      d.series.map((s) => s.date),
                      compareDate,
                    )}
                    width={72}
                    height={20}
                    color={STATUS[d.status].color}
                    domain={[lo, 1]}
                    label={`Conformance at each snapshot for ${d.id}`}
                  />
                </span>
                <span className="text-right font-mono text-sm font-semibold tabular">
                  {pct(d.conformance)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <Healthy repo={repo} />
    </section>
  );
}

function Healthy({ repo }: { repo: RepoBundle }) {
  if (repo.healthy.length === 0) return null;
  const shown = repo.healthy.slice(0, HEALTHY_SHOWN);
  return (
    <div className="mt-6 flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-base font-semibold tracking-tight">What holds</h3>
        {repo.healthy.length > shown.length && (
          <Link to={repoPath(repo.id, "decisions")} className={cn(linkCls, "text-sm")}>
            All {repo.healthy.length} holding decisions <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        )}
      </div>
      <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {shown.map((h) => {
          const d = repo.decisions.find((x) => x.id === h.decisionId);
          return (
            <li
              key={h.decisionId}
              className="flex min-w-0 flex-col gap-2 rounded-lg border bg-card p-4"
            >
              <div className="flex items-center justify-between gap-2">
                {d && <StatusPill status={d.status} />}
                {d && (
                  <span className="font-mono text-sm font-semibold tabular">
                    {pct(d.conformance)}
                  </span>
                )}
              </div>
              <p className="text-sm font-medium text-pretty">{d?.statement ?? h.decisionId}</p>
              <p className="text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
                {h.evidence} <ComputedMark className="ml-0.5 align-middle" />
              </p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
