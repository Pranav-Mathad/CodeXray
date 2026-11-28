// For screen tests only: reads the committed synthetic bundles from disk through the
// same loader the app uses. App code must not import this file; it uses Node modules.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { type Bundle, loadBundle, loadBundleList } from "./bundle";

const publicFolder = new URL("../../public/", import.meta.url);

const fromDisk = async (url: string): Promise<unknown> =>
  JSON.parse(await readFile(fileURLToPath(new URL(url, publicFolder)), "utf8"));

export async function loadFixture(repoId: "fixture" | "fixture-wide"): Promise<Bundle> {
  const list = await loadBundleList("bundles/", fromDisk);
  const entry = list.bundles.find((bundle) => bundle.repo_id === repoId);
  if (!entry) throw new Error(`bundles/index.json lists no "${repoId}" bundle`);
  return loadBundle(entry.path, "bundles/", fromDisk);
}
