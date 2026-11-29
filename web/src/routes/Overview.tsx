import { Fragment, type ReactNode } from "react";
import { useTitle } from "../components/cx/use-page";
import { STATUS } from "../cx/meta";
import type { Status } from "../cx/types";
import { AtAGlance } from "./overview/AtAGlance";
import { ServiceReport } from "./overview/Services";
import { useRepo } from "./RepoLayout";

/** The statuses that count as not holding in the verdict sentence, worst first. */
const NOT_HOLDING: Status[] = ["broken", "slipping", "spreading"];

/**
 * The report: a short verdict that names the parts of the code going against a decision and
 * those at risk, with the judging points beside it. The full lists live on their own tabs.
 */
export function Overview() {
  const repo = useRepo();
  useTitle(`Overview · ${repo.name}`);
  const compareDate = repo.sponsorDate ?? repo.beforeDate;

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_17.5rem] lg:items-start">
      <ServiceReport repo={repo} />
      <AtAGlance repo={repo} compareDate={compareDate} />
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
