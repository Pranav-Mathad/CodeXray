import { ArrowRight } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";
import { JourneyPreview } from "../components/cx/journeys";
import { FOCUS, cn } from "../components/cx/cn";
import { SectionHead, StatusDot } from "../components/cx/primitives";
import { useTitle } from "../components/cx/use-page";
import { repoPath } from "../cx/address";
import { STATUS, STATUS_ORDER, statusCounts } from "../cx/meta";
import type { JourneyBundle } from "../data/journeys";
import type { RepoBundle, Status } from "../cx/types";
import { AtAGlance } from "./overview/AtAGlance";
import { BeforeAfter } from "./overview/BeforeAfter";
import { FixFirst } from "./overview/FixFirst";
import { MainModules } from "./overview/Structure";
import { TrustStrip } from "./overview/TrustStrip";
import { useJourneys, useRepo } from "./RepoLayout";

/** The statuses that count as not holding in the verdict sentence, worst first. */
const NOT_HOLDING: Status[] = ["broken", "slipping", "spreading"];

const linkCls = cn(
  "inline-flex items-center gap-1 rounded-sm text-foreground hover:underline",
  FOCUS,
);

export function Overview() {
  const repo = useRepo();
  const journeys = useJourneys();
  useTitle(`Overview · ${repo.name}`);
  const compareDate = repo.sponsorDate ?? repo.beforeDate;

  return (
    <div className="flex flex-col gap-14">
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_17.5rem] lg:items-start">
        <FixFirst repo={repo} compareDate={compareDate} />
        <AtAGlance repo={repo} compareDate={compareDate} />
      </div>
      <HowItFits repo={repo} journeys={journeys} />
      <BeforeAfter repo={repo} compareDate={compareDate} />
      <DecisionList repo={repo} />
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

/** The verdict and the status bar; the decisions themselves are one click away. */
function DecisionList({ repo }: { repo: RepoBundle }) {
  const counts = statusCounts(repo.decisions);
  const total = repo.decisions.length;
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
    </section>
  );
}

/** Understandability: the main modules, then one request followed through them. */
function HowItFits({ repo, journeys }: { repo: RepoBundle; journeys: JourneyBundle | null }) {
  const first = journeys?.journeys[0];
  return (
    <section className="flex min-w-0 flex-col gap-5" aria-labelledby="overview-structure">
      <SectionHead
        title="The main modules and how they connect"
        id="overview-structure"
        aside={
          <Link to={repoPath(repo.id, "map")} className={linkCls}>
            Open the full map <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        }
      />
      <MainModules repo={repo} />
      {journeys && first && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h3 className="font-semibold">How they work together: {first.name.toLowerCase()}</h3>
            <Link to={repoPath(repo.id, "journeys")} className={cn(linkCls, "text-sm")}>
              Play the {journeys.journeys.length} journeys{" "}
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          </div>
          <Link
            to={repoPath(repo.id, "journeys")}
            className={cn(
              "block overflow-x-auto rounded-lg border bg-card transition-colors hover:border-foreground/40",
              FOCUS,
            )}
            aria-label={`Open the journey: ${first.name}`}
          >
            <JourneyPreview bundle={journeys} journey={first} />
          </Link>
        </div>
      )}
    </section>
  );
}
