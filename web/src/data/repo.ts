// Loads repositories for the screens. The list of repositories always comes from
// `bundles/index.json`. Each result is kept in memory per repository id, so switching tabs
// or screens never fetches the same bundle twice.
import type { BundleListEntry, CodeFile } from "../contracts/generated";
import { statusCounts } from "../cx/meta";
import type { RepoBundle, RepoSummary } from "../cx/types";
import { adaptBundle, decisionStatusCounts } from "./adapt";
import {
  type FetchJson,
  loadBundle,
  loadBundleList,
  loadBundleSummary,
  loadCodeAt,
} from "./bundle";

export interface RepoSource {
  /** The bundle list, in its stored order. */
  list(): Promise<BundleListEntry[]>;
  /** Light summaries of every listed repository: two small files each. */
  summaries(): Promise<RepoSummary[]>;
  /** The light summary of one repository. */
  summary(id: string): Promise<RepoSummary>;
  /** The full repository, adapted for the screens. */
  repo(id: string): Promise<RepoBundle>;
}

/** Keeps a promise per key; a failed load is dropped so the screen can try again. */
function cached<T>(store: Map<string, Promise<T>>, key: string, load: () => Promise<T>) {
  const hit = store.get(key);
  if (hit) return hit;
  const loading = load();
  store.set(key, loading);
  loading.catch(() => store.delete(key));
  return loading;
}

/**
 * A source of repositories read from `root` (the bundles folder) through `get`. Both
 * default to the app's own: the `bundles/` folder next to the page, fetched over HTTP.
 */
export function createRepoSource(root?: string, get?: FetchJson): RepoSource {
  let listing: Promise<BundleListEntry[]> | null = null;
  const fulls = new Map<string, Promise<RepoBundle>>();
  const summaries = new Map<string, Promise<RepoSummary>>();

  const list = (): Promise<BundleListEntry[]> => {
    if (!listing) {
      const loading = loadBundleList(root, get).then((l) => l.bundles);
      listing = loading;
      loading.catch(() => {
        if (listing === loading) listing = null;
      });
    }
    return listing;
  };

  const entry = async (id: string): Promise<BundleListEntry> => {
    const found = (await list()).find((b) => b.repo_id === id);
    if (!found) throw new Error(`bundles/index.json lists no "${id}" bundle`);
    return found;
  };

  const repo = (id: string): Promise<RepoBundle> =>
    cached(fulls, id, async () => adaptBundle(await loadBundle((await entry(id)).path, root, get)));

  const summary = (id: string): Promise<RepoSummary> =>
    cached(summaries, id, async () => {
      const e = await entry(id);
      // A repository already loaded in full needs no further request.
      const full = fulls.get(id);
      if (full) {
        const r = await full;
        return {
          id: r.id,
          label: e.label,
          name: r.name,
          synthetic: r.synthetic,
          snapshotDate: r.snapshotDate,
          statusCounts: statusCounts(r.decisions),
        };
      }
      const { index, decisions } = await loadBundleSummary(e.path, root, get);
      return {
        id: index.repo_id,
        label: e.label,
        name: index.repo,
        synthetic: index.synthetic,
        snapshotDate: index.snapshots.find((s) => s.role === "end")?.date ?? null,
        statusCounts: decisionStatusCounts(index, decisions),
      };
    });

  const all = async (): Promise<RepoSummary[]> =>
    Promise.all((await list()).map((b) => summary(b.repo_id)));

  return { list, summaries: all, summary, repo };
}

let appSource: RepoSource | null = null;
const source = (): RepoSource => (appSource ??= createRepoSource());

/** The bundle list of the app. */
export const loadRepoList = (): Promise<BundleListEntry[]> => source().list();
/** Summaries for the landing page and the repository switcher. */
export const loadRepoSummaries = (): Promise<RepoSummary[]> => source().summaries();
export const loadRepoSummary = (id: string): Promise<RepoSummary> => source().summary(id);
/** One full repository, fetched once per id. */
export const loadRepo = (id: string): Promise<RepoBundle> => source().repo(id);

/** The text of one cited file of a loaded repository (`code/<blob_sha>.json`), fetched once. */
export function loadEvidenceCode(
  repo: Pick<RepoBundle, "folder">,
  blobSha: string,
): Promise<CodeFile> {
  return loadCodeAt(repo.folder, blobSha);
}
