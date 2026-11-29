// For screen tests only: reads the committed synthetic bundles from disk through the
// same loader the app uses. App code must not import this file; it uses Node modules.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type Bundle, loadBundle, loadBundleList } from "./bundle";

// Vitest runs from the web/ folder. In the test environment `import.meta.url` is an http
// address, not a file path, so the folder is found from the working directory.
const fromPublic = (url: string): string => join(process.cwd(), "public", url);

const fromDisk = async (url: string): Promise<unknown> =>
  JSON.parse(await readFile(fromPublic(url), "utf8"));

export async function loadFixture(repoId: "fixture" | "fixture-wide"): Promise<Bundle> {
  const list = await loadBundleList("bundles/", fromDisk);
  const entry = list.bundles.find((bundle) => bundle.repo_id === repoId);
  if (!entry) throw new Error(`bundles/index.json lists no "${repoId}" bundle`);
  return loadBundle(entry.path, "bundles/", fromDisk);
}

/**
 * Answers the app's own requests for `bundles/...` from the committed files on disk, so a
 * rendered screen loads its repository the way it does in the browser. Any other request
 * fails. Returns a function that puts the previous `fetch` back.
 */
export function serveBundlesFromDisk(): () => void {
  const previous = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const at = url.indexOf("bundles/");
    if (at < 0) return new Response(null, { status: 404 });
    try {
      const text = await readFile(fromPublic(url.slice(at)), "utf8");
      return new Response(text, { headers: { "content-type": "application/json" } });
    } catch {
      return new Response(null, { status: 404 });
    }
  }) as typeof fetch;
  return () => {
    globalThis.fetch = previous;
  };
}
