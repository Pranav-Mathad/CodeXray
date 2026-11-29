import { Navigate, useSearchParams } from "react-router";
import { JourneyPlayer } from "../components/cx/journeys";
import { useTitle } from "../components/cx/use-page";
import { repoPath } from "../cx/address";
import { useJourneys, useRepo } from "./RepoLayout";

/** Journeys: follow one user action through the code, the quickest way into a new codebase. */
export function Journeys() {
  const repo = useRepo();
  const journeys = useJourneys();
  const [params] = useSearchParams();
  const start = {
    journey: params.get("j"),
    stop: Math.max(0, Number(params.get("s") ?? 1) - 1 || 0),
  };
  useTitle(`Journeys · ${repo.name}`);
  // The repository cards open here; a repository with no journeys opens on its report.
  if (!journeys) return <Navigate replace to={repoPath(repo.id)} />;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 className="text-2xl font-semibold tracking-tight text-balance">
          Follow one request through the code
        </h2>
        <p className="text-sm text-muted-foreground">
          A dip goes down into core code, a rise brings the result back. Press Play or pick a stop.
        </p>
      </div>
      <JourneyPlayer repo={repo} bundle={journeys} start={start} />
      <p className="text-xs text-muted-foreground">
        These journeys are a hand-traced sample for {repo.name}, not yet produced by the pipeline.
        File paths are shortened to the module folder.
      </p>
    </div>
  );
}
