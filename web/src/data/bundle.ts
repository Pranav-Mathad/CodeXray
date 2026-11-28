// Loads the prepared data for one repository. The app reads only these static files:
// it needs no server and never calls an AI model (spec.md §10.1).
import type {
  BundleIndex,
  BundleList,
  DecisionsFile,
  FindingsFile,
  MapFile,
} from "../contracts/generated";

export interface Bundle {
  index: BundleIndex;
  findings: FindingsFile;
  decisions: DecisionsFile;
  map: MapFile;
}

type FetchJson = (url: string) => Promise<unknown>;

const fetchJson: FetchJson = async (url) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url} (${response.status})`);
  return response.json();
};

/** Folder holding `index.json` and one folder per repository, relative to the page. */
export const bundlesRoot = (): string => `${import.meta.env.BASE_URL}bundles/`;

/**
 * The pipeline validates every file it writes. Here we only confirm the file is the
 * version this app was built for, so a stale bundle fails with a clear message.
 */
export function expectSchema<T extends { schema: string }>(
  data: unknown,
  schema: T["schema"],
  url: string,
): T {
  const found = (data as { schema?: unknown } | null)?.schema;
  if (found !== schema) {
    throw new Error(`${url} has schema ${JSON.stringify(found)}; this app reads "${schema}"`);
  }
  return data as T;
}

export async function loadBundleList(
  root = bundlesRoot(),
  get: FetchJson = fetchJson,
): Promise<BundleList> {
  const url = `${root}index.json`;
  return expectSchema<BundleList>(await get(url), "codexray.bundles/1", url);
}

export async function loadBundle(
  indexPath: string,
  root = bundlesRoot(),
  get: FetchJson = fetchJson,
): Promise<Bundle> {
  const indexUrl = `${root}${indexPath}`;
  const folder = indexUrl.slice(0, indexUrl.lastIndexOf("/") + 1);
  const index = expectSchema<BundleIndex>(await get(indexUrl), "codexray.bundle/1", indexUrl);

  const part = async <T extends { schema: string }>(key: string, schema: T["schema"]) => {
    const file = index.files[key];
    if (!file) throw new Error(`${indexUrl} lists no "${key}" file`);
    return expectSchema<T>(await get(folder + file), schema, folder + file);
  };

  const [findings, decisions, map] = await Promise.all([
    part<FindingsFile>("findings", "codexray.findings/1"),
    part<DecisionsFile>("decisions", "codexray.decisions/1"),
    part<MapFile>("map", "codexray.map/1"),
  ]);
  return { index, findings, decisions, map };
}
