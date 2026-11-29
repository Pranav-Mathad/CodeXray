import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

const BUNDLES = fileURLToPath(new URL("./public/bundles", import.meta.url));

/**
 * The dev server reads `public/bundles` from disk on every request. Vite keeps a list of
 * public files from its start, and an installed bundle replaces `index.json` by renaming a
 * new file over it, which drops it from that list. Without this, a repository imported or
 * installed while `make web` runs would not appear until the dev server restarts.
 */
function bundlesFromDisk(): Plugin {
  return {
    name: "codexray-bundles-from-disk",
    configureServer(server) {
      server.middlewares.use("/bundles", async (req, res, next) => {
        const rel = decodeURIComponent((req.url ?? "/").split("?")[0] ?? "/");
        const path = resolve(BUNDLES, `.${rel}`);
        if (!path.startsWith(BUNDLES + sep) || !path.endsWith(".json")) return next();
        try {
          const body = await readFile(path);
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "no-cache");
          res.end(body);
        } catch {
          next();
        }
      });
    },
  };
}

export default defineConfig({
  // Relative asset paths, so the built bundle works from any folder or static host.
  base: "./",
  plugins: [react(), tailwindcss(), bundlesFromDisk()],
  // `make web` sends the import requests to `codexray serve` (default port) when it runs.
  server: { proxy: { "/api": "http://127.0.0.1:8787" } },
  test: {
    environment: "jsdom",
  },
});
