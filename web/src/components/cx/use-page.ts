import { useEffect, useState } from "react";

/**
 * Sets the browser tab title to "<title> · CodeXray"; null sets "CodeXray". Undefined
 * leaves the title alone, for a layout whose screen sets its own.
 */
export function useTitle(title: string | null | undefined): void {
  useEffect(() => {
    if (title === undefined) return;
    document.title = title ? `${title} · CodeXray` : "CodeXray";
  }, [title]);
}

export type Loaded<T> =
  { state: "loading" } | { state: "ready"; value: T } | { state: "failed"; why: string };

/**
 * Runs `load` when `key` changes and keeps its result. A result that arrives after the key
 * has changed again is dropped.
 */
export function useLoaded<T>(load: () => Promise<T>, key: string): Loaded<T> {
  const [result, setResult] = useState<{ key: string; loaded: Loaded<T> }>({
    key,
    loaded: { state: "loading" },
  });
  useEffect(() => {
    let current = true;
    load().then(
      (value) => current && setResult({ key, loaded: { state: "ready", value } }),
      (error: unknown) =>
        current &&
        setResult({
          key,
          loaded: { state: "failed", why: error instanceof Error ? error.message : String(error) },
        }),
    );
    return () => {
      current = false;
    };
    // `load` is rebuilt on every render; `key` says when the request really changes.
  }, [key]);
  return result.key === key ? result.loaded : { state: "loading" };
}
