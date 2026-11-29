// Talks to `codexray serve` on this machine, which runs `codexray import` for a repository
// link. On a static host there is no such server: `importService` then resolves to null and
// the landing page shows no import box. The app still never calls a model.

export interface ImportJob {
  repo_id: string;
  /** "owner/name". */
  name: string;
  state: "running" | "done" | "failed";
  /** The step running or last run, for example "parse"; null before the first. */
  step: string | null;
  steps: string[];
  /** The end of the import's log. */
  log: string[];
}

export interface ImportService {
  /** Whether the AI judge runs for imports (the gateway key is set where the server runs). */
  judge: boolean;
  /** The current or last import since the server started. */
  last: ImportJob | null;
}

const API = "api/import";

async function readJson(res: Response): Promise<unknown> {
  const type = res.headers.get("Content-Type") ?? "";
  return type.includes("application/json") ? res.json() : null;
}

/** The import service, or null when the page is not served by `codexray serve`. */
export async function importService(): Promise<ImportService | null> {
  try {
    const res = await fetch(API, { cache: "no-store" });
    if (!res.ok) return null;
    const data = (await readJson(res)) as (ImportService & { available?: boolean }) | null;
    return data?.available ? { judge: data.judge, last: data.last } : null;
  } catch {
    return null;
  }
}

/** Starts an import; throws with the server's own message when it refuses. */
export async function startImport(link: string): Promise<ImportJob> {
  const res = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ link }),
  });
  const data = (await readJson(res)) as (ImportJob & { error?: string }) | null;
  if (!res.ok || !data) throw new Error(data?.error ?? `the server answered ${res.status}`);
  return data;
}

export async function importJob(repoId: string): Promise<ImportJob> {
  const res = await fetch(`${API}/${encodeURIComponent(repoId)}`, { cache: "no-store" });
  const data = (await readJson(res)) as (ImportJob & { error?: string }) | null;
  if (!res.ok || !data) throw new Error(data?.error ?? `the server answered ${res.status}`);
  return data;
}
