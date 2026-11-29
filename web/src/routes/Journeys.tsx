import { useSearchParams } from "react-router";
import { JourneyPlayer } from "../components/cx/journeys";
import { useTitle } from "../components/cx/use-page";
import { NotFound } from "./NotFound";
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
  if (!journeys) return <NotFound inRepo />;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex max-w-3xl flex-col gap-2">
        <h2 className="text-2xl font-semibold tracking-tight text-balance">
          Follow one request through the code
        </h2>
        <p className="text-pretty text-muted-foreground">
          Each journey starts with something a person does in the browser and follows it through the
          modules that handle it. The height of the line is the layer: a dip goes down into core
          code, a rise brings the result back up. Press Play or pick any stop.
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
