import { ArrowRight } from "lucide-react";
import { Link } from "react-router";
import { repoPath } from "../../cx/address";
import { fmt, pct } from "../../cx/meta";
import type { RepoBundle } from "../../cx/types";
import { NotMeasured } from "./badges";
import { FOCUS, cn } from "./cn";
import { SectionHead } from "./primitives";

/** The small map on the Overview. For now: the stored grain numbers and a link to the Map. */
export function OverviewMap({ repo }: { repo: RepoBundle }) {
  const share = repo.yardsticks.againstGrainShare.now;
  const pairs = repo.yardsticks.twoWayPairs.now;
  return (
    <div className="flex flex-col gap-4">
      <SectionHead
        eyebrow="Map"
        title="Which module uses which"
        aside={
          <Link
            to={repoPath(repo.id, "map")}
            className={cn(
              "inline-flex items-center gap-1 rounded-sm text-foreground hover:underline",
              FOCUS,
            )}
          >
            Open map <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        }
      />
      <p className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs text-muted-foreground">
        <span>
          against grain{" "}
          {share === null ? (
            <NotMeasured />
          ) : (
            <span className="font-semibold text-accent tabular">{pct(share)}</span>
          )}
        </span>
        <span>
          two-way pairs{" "}
          {pairs === null ? (
            <NotMeasured />
          ) : (
            <span className="font-semibold text-foreground tabular">{fmt(pairs)}</span>
          )}
        </span>
      </p>
    </div>
  );
}
