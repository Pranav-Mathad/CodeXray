import { useEffect, useState } from "react";
import { Navigate, Route, Routes, useParams } from "react-router";
import { Shell } from "./components/Shell";
import type { BundleList } from "./contracts/generated";
import { type Bundle, loadBundle, loadBundleList } from "./data/bundle";
import { SCREENS } from "./screens";
import { Decisions } from "./screens/Decisions";
import { Placeholder } from "./screens/Placeholder";

type Loaded<T> =
  { state: "loading" } | { state: "ready"; value: T } | { state: "failed"; why: string };

function useLoaded<T>(load: () => Promise<T>, key: string): Loaded<T> {
  const [result, setResult] = useState<Loaded<T>>({ state: "loading" });
  useEffect(() => {
    let current = true;
    setResult({ state: "loading" });
    load().then(
      (value) => current && setResult({ state: "ready", value }),
      (error: unknown) => current && setResult({ state: "failed", why: String(error) }),
    );
    return () => {
      current = false;
    };
    // `load` is rebuilt on every render; `key` says when the request really changes.
  }, [key]);
  return result;
}

// Routes are /<repo>/<screen>, kept in the address bar after the "#", so every view has
// a permanent link and the app works from any static host (spec.md §10.3).
export function App() {
  const list = useLoaded(() => loadBundleList(), "list");
  if (list.state === "loading") return <main>Loading…</main>;
  if (list.state === "failed") return <main role="alert">{list.why}</main>;
  const first = list.value.bundles[0];
  if (!first) return <main>No repository bundles found in bundles/index.json.</main>;

  return (
    <Routes>
      <Route path="/:repoId/:screen" element={<RepoScreen list={list.value} />} />
      <Route path="*" element={<Navigate to={`/${first.repo_id}/${SCREENS[0]!.path}`} replace />} />
    </Routes>
  );
}

function RepoScreen({ list }: { list: BundleList }) {
  const { repoId, screen: screenPath } = useParams();
  const entry = list.bundles.find((bundle) => bundle.repo_id === repoId);
  const screen = SCREENS.find((candidate) => candidate.path === screenPath);
  const bundle = useLoaded<Bundle | null>(
    () => (entry ? loadBundle(entry.path) : Promise.resolve(null)),
    entry?.path ?? "",
  );

  if (!entry || !screen) return <Navigate to="/" replace />;
  if (bundle.state === "loading") return <main>Loading…</main>;
  if (bundle.state === "failed") return <main role="alert">{bundle.why}</main>;
  if (!bundle.value) return <Navigate to="/" replace />;

  return (
    <Shell index={bundle.value.index}>
      {screen.path === "decisions" ? (
        <Decisions bundle={bundle.value} />
      ) : (
        <Placeholder screen={screen} />
      )}
    </Shell>
  );
}
