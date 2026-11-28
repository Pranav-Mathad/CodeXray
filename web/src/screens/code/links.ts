// Pure helpers for the code pane: reading the address and building the two link kinds
// of spec.md §4.4 (a public host link where the host is known, an editor link always).

/** "<blob_sha>:<start>-<end>" (lines 1-based, inclusive) or null when malformed. */
export function parseAt(at: string): { blobSha: string; start: number; end: number } | null {
  const match = /^([0-9a-f]{4,64}):(\d+)(?:-(\d+))?$/.exec(at.trim());
  if (!match) return null;
  const start = Number(match[2]);
  const end = match[3] === undefined ? start : Number(match[3]);
  if (start < 1 || end < start) return null;
  return { blobSha: match[1]!, start, end };
}

/** "<hostUrl>/blob/<sha>/<path>#L<start>-L<end>", or null for a private repository. */
export function hostLink(
  hostUrl: string | null,
  sha: string,
  path: string,
  start: number,
  end: number,
): string | null {
  if (!hostUrl) return null;
  const base = hostUrl.replace(/\/+$/, "");
  const file = path.split("/").map(encodeURIComponent).join("/");
  const lines = start === end ? `#L${start}` : `#L${start}-L${end}`;
  return `${base}/blob/${sha}/${file}${lines}`;
}

/** "vscode://file/<localRoot>/<path>:<line>", for the reader's own clone. */
export function editorLink(localRoot: string, path: string, line: number): string {
  const root = localRoot.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  const rooted = root.startsWith("/") ? root : `/${root}`;
  return `vscode://file${rooted}/${path.replace(/^\/+/, "")}:${line}`;
}

/** The `at` value for an evidence range, the inverse of `parseAt`. */
export function atOf(blobSha: string, start: number, end: number): string {
  return `${blobSha}:${start}-${end}`;
}
