// Journeys: one user action traced through the main modules, step by step. They sit next to a
// repository's bundle as `journeys.json`; a repository without that file has no journeys and
// the screens leave the Journeys tab out.
import { bundlesRoot } from "./bundle";
import { loadRepoList } from "./repo";

export type JourneyVia = { kind: "call" | "queue" | "ws" | "find"; label: string } | null;

export interface JourneyStop {
  /** Index into the bundle's lanes. */
  lane: number;
  module: string;
  /** A short verb phrase shown on the node. */
  label: string;
  /** One sentence for a newcomer. */
  caption: string;
  /** "path:line" of the code that runs at this stop. */
  file: string;
  method: string;
  /** How the request reached this stop; null on the first stop. */
  via: JourneyVia;
  /** Set when this step is a ranked finding. */
  findingRank: number | null;
  payload: { type: string; definedIn: string; fields: { key: string; value: string }[] };
}

export interface Journey {
  id: string;
  name: string;
  summary: string;
  stops: JourneyStop[];
}

export interface JourneyBundle {
  lanes: string[];
  journeys: Journey[];
}

const loaded = new Map<string, Promise<JourneyBundle | null>>();

/** The repository's journeys, or null when its bundle folder holds none. */
export function loadJourneys(repoId: string): Promise<JourneyBundle | null> {
  const hit = loaded.get(repoId);
  if (hit) return hit;
  const loading = (async () => {
    const entry = (await loadRepoList()).find((b) => b.repo_id === repoId);
    if (!entry) return null;
    const folder = entry.path.includes("/")
      ? entry.path.slice(0, entry.path.lastIndexOf("/") + 1)
      : "";
    try {
      const res = await fetch(`${bundlesRoot()}${folder}journeys.json`);
      if (!res.ok) return null;
      const data = (await res.json()) as JourneyBundle;
      return Array.isArray(data.journeys) && data.journeys.length > 0 ? data : null;
    } catch {
      return null;
    }
  })();
  loaded.set(repoId, loading);
  return loading;
}
