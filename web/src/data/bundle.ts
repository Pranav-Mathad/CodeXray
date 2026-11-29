// Loads the prepared data for one repository. The app reads only these static files:
// it needs no server and never calls an AI model (spec.md §10.1).
import type {
  BeforeAfterFile,
  BundleIndex,
  BundleList,
  CodeFile,
  DecisionsFile,
  FindingsFile,
  LayoutsFile,
  MapFile,
  ReportFile,
} from "../contracts/generated";

export interface Bundle {
  index: BundleIndex;
  findings: FindingsFile;
  decisions: DecisionsFile;
  map: MapFile;
  layouts: LayoutsFile;
  beforeAfter: BeforeAfterFile;
  report: ReportFile;
  /** URL of the bundle folder, ending with "/". Code files live under `code/` in it. */
  folder: string;
}

/**
 * The sponsor date of spec.md §12.1 as an ISO date, read from the bundle's own snapshot
 * list, or null when the bundle has no snapshot with that role.
 */
export function sponsorDate(index: BundleIndex): string | null {
  return index.snapshots.find((snapshot) => snapshot.role === "sponsor_date")?.date ?? null;
}

export type FetchJson = (url: string) => Promise<unknown>;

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

// How each bundle folder was read, so code files come from the same place as the rest
// of the bundle (the network in the app, the disk in tests).
const readers = new Map<string, FetchJson>();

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

  const [findings, decisions, map, layouts, beforeAfter, report] = await Promise.all([
    part<FindingsFile>("findings", "codexray.findings/1"),
    part<DecisionsFile>("decisions", "codexray.decisions/1"),
    part<MapFile>("map", "codexray.map/1"),
    part<LayoutsFile>("layouts", "codexray.layouts/1"),
    part<BeforeAfterFile>("before_after", "codexray.before_after/1"),
    part<ReportFile>("report", "codexray.report/1"),
  ]);
  readers.set(folder, get);
  return { index, findings, decisions, map, layouts, beforeAfter, report, folder };
}

/**
 * Only `index.json` and `decisions.json` of one bundle: enough for a list of repositories
 * without loading every map.
 */
export async function loadBundleSummary(
  indexPath: string,
  root = bundlesRoot(),
  get: FetchJson = fetchJson,
): Promise<Pick<Bundle, "index" | "decisions" | "folder">> {
  const indexUrl = `${root}${indexPath}`;
  const folder = indexUrl.slice(0, indexUrl.lastIndexOf("/") + 1);
  const index = expectSchema<BundleIndex>(await get(indexUrl), "codexray.bundle/1", indexUrl);
  const file = index.files["decisions"];
  if (!file) throw new Error(`${indexUrl} lists no "decisions" file`);
  const decisions = expectSchema<DecisionsFile>(
    await get(folder + file),
    "codexray.decisions/1",
    folder + file,
  );
  return { index, decisions, folder };
}

/**
 * What a repository card on the landing page needs: `index.json`, `decisions.json`,
 * `report.json` and `before_after.json`. The map and the findings are left out, so the
 * card never waits for the largest files.
 */
export async function loadBundleCard(
  indexPath: string,
  root = bundlesRoot(),
  get: FetchJson = fetchJson,
): Promise<Pick<Bundle, "index" | "decisions" | "report" | "beforeAfter" | "folder">> {
  const { index, decisions, folder } = await loadBundleSummary(indexPath, root, get);
  const part = async <T extends { schema: string }>(key: string, schema: T["schema"]) => {
    const file = index.files[key];
    if (!file) throw new Error(`${folder}index.json lists no "${key}" file`);
    return expectSchema<T>(await get(folder + file), schema, folder + file);
  };
  const [report, beforeAfter] = await Promise.all([
    part<ReportFile>("report", "codexray.report/1"),
    part<BeforeAfterFile>("before_after", "codexray.before_after/1"),
  ]);
  return { index, decisions, report, beforeAfter, folder };
}

/** Only `findings.json` of one bundle, for the "fix first" line of a repository card. */
export async function loadBundleFindings(
  indexPath: string,
  root = bundlesRoot(),
  get: FetchJson = fetchJson,
): Promise<FindingsFile> {
  const indexUrl = `${root}${indexPath}`;
  const folder = indexUrl.slice(0, indexUrl.lastIndexOf("/") + 1);
  const index = expectSchema<BundleIndex>(await get(indexUrl), "codexray.bundle/1", indexUrl);
  const file = index.files["findings"];
  if (!file) throw new Error(`${indexUrl} lists no "findings" file`);
  return expectSchema<FindingsFile>(await get(folder + file), "codexray.findings/1", folder + file);
}

// Keyed by file URL. A blob's content never changes, so a cached file stays correct.
const codeCache = new Map<string, Promise<CodeFile>>();

/**
 * The text of one cited file, from `code/<blob_sha>.json` in the bundle folder. Each file
 * is fetched once; later calls for the same bundle and blob reuse the first result.
 */
export function loadCode(bundle: Bundle, blobSha: string): Promise<CodeFile> {
  return loadCodeAt(bundle.folder, blobSha);
}

/** The same as `loadCode`, for a caller that holds only the bundle folder URL. */
export function loadCodeAt(folder: string, blobSha: string): Promise<CodeFile> {
  if (!/^[0-9a-f]+$/.test(blobSha)) {
    return Promise.reject(new Error(`${JSON.stringify(blobSha)} is not a blob id`));
  }
  const url = `${folder}code/${blobSha}.json`;
  const cached = codeCache.get(url);
  if (cached) return cached;

  const get = readers.get(folder) ?? fetchJson;
  const loading = get(url).then((data) => {
    const code = expectSchema<CodeFile>(data, "codexray.code/1", url);
    if (code.blob_sha !== blobSha) {
      throw new Error(`${url} holds blob ${code.blob_sha}, not ${blobSha}`);
    }
    return code;
  });
  codeCache.set(url, loading);
  // A failed load is not kept, so the screen can try again.
  loading.catch(() => codeCache.delete(url));
  return loading;
}
