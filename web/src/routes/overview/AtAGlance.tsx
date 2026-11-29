// The report's side column: one line per judging point, each from a stored value and each a link
// to the tab that explains it, so the first screen of the report answers all of them.
import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { FOCUS, cn } from "../../components/cx/cn";
import { allFindings } from "../../components/cx/finding-fix";
import { type RepoTab, repoPath } from "../../cx/address";
import { STATUS, fmt, statusCounts } from "../../cx/meta";
import type { RepoBundle } from "../../cx/types";
import { impactCounts } from "../change/impact";

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "2025-03-01" as "March 2025"; the date itself when it has no readable month. */
function monthYear(date: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(date);
  const name = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && name ? `${name} ${m[1]}` : date;
}

function Item({
  to,
  label,
  value,
  detail,
}: {
  to: string;
  label: string;
  value: ReactNode;
  detail: ReactNode;
}) {
  return (
    <li>
      <Link
        to={to}
        className={cn(
          "group flex flex-col gap-0.5 px-4 py-3.5 transition-colors hover:bg-background/70",
          FOCUS,
        )}
      >
        <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          {label}
          <ArrowUpRight
            className="size-3.5 opacity-0 transition-opacity group-hover:opacity-100"
            aria-hidden
          />
        </span>
        <span className="text-lg leading-snug font-semibold">{value}</span>
        <span className="text-xs leading-relaxed text-muted-foreground">{detail}</span>
      </Link>
    </li>
  );
}

export function AtAGlance({ repo, compareDate }: { repo: RepoBundle; compareDate: string }) {
  const path = (tab?: RepoTab) => repoPath(repo.id, tab);
  const total = allFindings(repo).length;
  const counts = statusCounts(repo.decisions);
  const holding = counts.holding + counts.mostly_holding;
  const impact = impactCounts(repo, compareDate);
  const rerun = repo.stability.find((s) => s.test === "identical_rerun");
  const calls = repo.usage.reduce((s, u) => s + u.calls, 0);
  const cost = repo.usage.reduce((s, u) => s + u.cost, 0);

  return (
    <aside aria-label="At a glance" className="flex flex-col gap-2">
      {/* Same height and rule as the "What to fix first" heading beside it, so the two labels
          share a line and both columns start below the same rule. */}
      <div className="flex h-7 items-end border-b pb-3 box-content">
        <h2 className="text-sm font-medium text-muted-foreground">At a glance</h2>
      </div>
      <ul className="flex flex-col divide-y overflow-hidden rounded-lg border bg-card">
        <Item
          to={path("findings")}
          label="Findings"
          value={`${fmt(total)} ranked`}
          detail="The parts of the code behind the first ten are on the left."
        />
        {repo.decisions.length > 0 && (
          <Item
            to={path("decisions")}
            label="Decisions"
            value={`${holding} of ${repo.decisions.length} still holding`}
            detail={
              [
                counts.broken > 0 && `${counts.broken} ${STATUS.broken.label.toLowerCase()}`,
                counts.slipping > 0 && `${counts.slipping} ${STATUS.slipping.label.toLowerCase()}`,
                counts.spreading > 0 &&
                  `${counts.spreading} ${STATUS.spreading.label.toLowerCase()}`,
              ]
                .filter(Boolean)
                .join(", ") || "None getting worse."
            }
          />
        )}
        {impact.total > 0 && (
          <Item
            to={path("change")}
            label={`Since ${monthYear(compareDate)}`}
            value={`${impact.worse} of ${impact.total} measures worse`}
            detail={
              impact.better > 0
                ? `${impact.better} got better. Shows change, not its cause.`
                : "Shows change, not its cause."
            }
          />
        )}
        {rerun && (
          <Item
            to={path("trust")}
            label="Robustness"
            value={`Top 10 kept: ${Math.round(rerun.top10 * 10)} of 10`}
            detail="On an identical re-run."
          />
        )}
        <Item
          to={path("trust")}
          label="AI use"
          value={
            repo.usage.length === 0 ? "No AI calls" : `$${cost.toFixed(2)}, ${fmt(calls)} calls`
          }
          detail="Ranking uses no AI model."
        />
      </ul>
    </aside>
  );
}
