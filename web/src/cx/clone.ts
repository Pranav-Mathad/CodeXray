// The folder of the reader's own clone, for the "open in editor" link (spec.md §4.4). The
// bundle holds no absolute path, so the reader gives it once and it stays in this browser.
// The storage key is the one the code pane has always used, so a saved folder carries over.

const rootKey = (repoId: string) => `codexray.root.${repoId}`;

/** The saved clone folder for a repository, or null when none is saved or storage is blocked. */
export function readCloneRoot(repoId: string): string | null {
  try {
    const value = localStorage.getItem(rootKey(repoId));
    return value && value.trim() ? value : null;
  } catch {
    return null;
  }
}

/** Saves the clone folder; an empty value forgets it. Returns false when storage is blocked. */
export function writeCloneRoot(repoId: string, value: string): boolean {
  try {
    const trimmed = value.trim();
    if (trimmed) localStorage.setItem(rootKey(repoId), trimmed);
    else localStorage.removeItem(rootKey(repoId));
    return true;
  } catch {
    return false;
  }
}
