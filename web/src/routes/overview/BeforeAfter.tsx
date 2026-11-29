import { ArrowRight } from "lucide-react";
import { Link } from "react-router";
import { FOCUS, cn } from "../../components/cx/cn";
import { SectionHead } from "../../components/cx/primitives";
import { repoPath } from "../../cx/address";
import type { RepoBundle } from "../../cx/types";
import { Impact } from "../change/impact";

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
export function monthYear(date: string): string {
  const m = /^(\d{4})-(\d{2})/.exec(date);
  const name = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && name ? `${name} ${m[1]}` : date;
}

/** The report's view of the bonus question: the impact panel, short form. */
export function BeforeAfter({ repo, compareDate }: { repo: RepoBundle; compareDate: string }) {
  return (
    <section className="flex flex-col gap-4" aria-labelledby="before-after">
      <SectionHead
        title={`Before and after ${monthYear(compareDate)}`}
        id="before-after"
        aside={
          <Link
            to={repoPath(repo.id, "change")}
            className={cn(
              "inline-flex items-center gap-1 rounded-sm text-foreground hover:underline",
              FOCUS,
            )}
          >
            Full comparison <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        }
      />
      <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
        {repo.adoptionDate ? (
          <>
            The team adopted AI coding tools around{" "}
            <span className="font-mono text-foreground">{repo.adoptionDate.slice(0, 7)}</span>. Here
            is how the structure moved from {monthYear(compareDate)} to now.
          </>
        ) : (
          <>How the structure moved from {monthYear(compareDate)} to now.</>
        )}
      </p>
      <Impact repo={repo} compareDate={compareDate} compact />
    </section>
  );
}
