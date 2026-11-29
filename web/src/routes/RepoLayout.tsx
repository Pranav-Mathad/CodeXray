import { Link, Outlet, useLocation, useOutletContext, useParams } from "react-router";
import { type RepoTab, repoPath } from "../cx/address";
import { fmt } from "../cx/meta";
import type { RepoBundle } from "../cx/types";
import { FOCUS, cn } from "../components/cx/cn";
import { allFindings } from "../components/cx/finding-fix";
import { SiteFooter, SiteHeader } from "../components/cx/site-header";
import { useLoaded, useTitle } from "../components/cx/use-page";
import { type JourneyBundle, loadJourneys } from "../data/journeys";
import { loadRepo, loadRepoList } from "../data/repo";
import { NotFound } from "./NotFound";

interface RepoContext {
  repo: RepoBundle;
  journeys: JourneyBundle | null;
}

/**
 * The repository every screen under `/r/:repo` shows, loaded once by the layout. Call it
 * from any screen rendered inside the repository's routes.
 */
export function useRepo(): RepoBundle {
  return useOutletContext<RepoContext>().repo;
}

/** The repository's journeys, or null when its bundle folder holds none. */
export function useJourneys(): JourneyBundle | null {
  return useOutletContext<RepoContext>().journeys;
}

/**
 * The tab row. `also` lists the screens that are reached from a tab's page rather than from
 * the row; while one of them is open, that tab is marked as current.
 */
const TABS: { tab?: RepoTab; label: string; also?: RepoTab[] }[] = [
  { label: "Report", also: ["decisions"] },
  { tab: "journeys", label: "Journeys" },
  { tab: "findings", label: "Findings" },
  { tab: "map", label: "Map", also: ["size"] },
  { tab: "change", label: "Before and after" },
  { tab: "trust", label: "Approach" },
];

type Load =
  { state: "missing" } | { state: "found"; repo: RepoBundle; journeys: JourneyBundle | null };

export function RepoLayout() {
  const id = useParams().repo ?? "";
  const loaded = useLoaded<Load>(async () => {
    const list = await loadRepoList();
    if (!list.some((b) => b.repo_id === id)) return { state: "missing" };
    const [repo, journeys] = await Promise.all([loadRepo(id), loadJourneys(id)]);
    return { state: "found", repo, journeys };
  }, id);

  const found = loaded.state === "ready" && loaded.value.state === "found" ? loaded.value : null;
  const repo = found ? found.repo : null;
  // Once the repository is loaded, each screen sets its own title.
  useTitle(
    loaded.state === "ready" && loaded.value.state === "missing"
      ? "Not found"
      : repo
        ? undefined
        : id,
  );

  if (loaded.state === "ready" && loaded.value.state === "missing") {
    return (
      <div className="flex min-h-dvh flex-col">
        <SiteHeader />
        <main className="mx-auto w-full max-w-[1320px] flex-1 px-4 py-8 md:px-6 md:py-10">
          <NotFound what={`No repository "${id}" is listed in bundles/index.json.`} />
        </main>
        <SiteFooter />
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader current={id} />
      {loaded.state === "loading" && (
        <main className="mx-auto w-full max-w-[1320px] flex-1 px-4 py-10 md:px-6">
          <p className="font-mono text-xs text-muted-foreground" aria-live="polite">
            Loading the {id} report…
          </p>
        </main>
      )}
      {loaded.state === "failed" && (
        <main className="mx-auto w-full max-w-[1320px] flex-1 px-4 py-10 md:px-6">
          <div role="alert" className="flex max-w-2xl flex-col gap-2 rounded-lg border bg-card p-5">
            <p className="font-semibold">The {id} report could not be loaded.</p>
            <p className="font-mono text-xs text-muted-foreground">{loaded.why}</p>
            <Link to="/" className={cn("self-start rounded-sm text-sm underline", FOCUS)}>
              Back to all reports
            </Link>
          </div>
        </main>
      )}
      {found && <RepoBody repo={found.repo} journeys={found.journeys} />}
    </div>
  );
}

function RepoBody({ repo, journeys }: { repo: RepoBundle; journeys: JourneyBundle | null }) {
  const modules = repo.modules.filter((m) => m.presentAtEnd).length;
  // Two names and a count keep the line short; the full list is the line's tooltip.
  const langs =
    repo.languages.length > 2
      ? `${repo.languages.slice(0, 2).join(" + ")} +${repo.languages.length - 2}`
      : repo.languages.join(" + ");
  const facts = [
    repo.host ? repo.host.replace(/^[a-z]+:\/\//i, "").replace(/\/+$/, "") : "private repository",
    langs || null,
    `${fmt(repo.prodLoc)} production lines`,
    `${fmt(modules)} ${modules === 1 ? "module" : "modules"}`,
  ].filter(Boolean);
  const context: RepoContext = { repo, journeys };
  return (
    <>
      <div className="border-b">
        <div className="mx-auto flex max-w-[1320px] flex-col gap-4 px-4 pt-6 md:px-6">
          <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
            <div className="flex min-w-0 flex-col gap-1.5">
              <h1 className="text-2xl font-semibold tracking-tight break-words md:text-3xl">
                {repo.name}
              </h1>
              <p
                className="flex flex-wrap gap-x-1.5 font-mono text-xs text-muted-foreground"
                title={repo.languages.join(", ")}
              >
                {facts.map((f, i) => (
                  <span key={i} className="whitespace-nowrap">
                    {i > 0 && "· "}
                    {f}
                  </span>
                ))}
              </p>
            </div>
            <dl className="flex shrink-0 flex-wrap gap-x-5 gap-y-1 font-mono text-[11px] text-muted-foreground">
              <div className="flex gap-1.5">
                <dt>snapshot</dt>
                <dd className="text-foreground tabular">{repo.snapshotDate}</dd>
              </div>
              <div className="flex gap-1.5">
                <dt>commit</dt>
                <dd className="text-foreground tabular" title={repo.endSha}>
                  {repo.endSha.slice(0, 10)}
                </dd>
              </div>
            </dl>
          </div>
          {repo.synthetic && (
            <p
              role="note"
              className="rounded-md border border-dashed border-foreground/40 bg-muted px-3 py-2 text-sm"
            >
              <strong className="font-semibold">Synthetic fixture data.</strong>{" "}
              <span className="text-muted-foreground">
                This bundle is made up to test the pipeline and the screens. It describes no real
                project.
              </span>
            </p>
          )}
          <RepoNav
            repoId={repo.id}
            counts={{ findings: allFindings(repo).length }}
            hide={journeys ? [] : ["journeys"]}
          />
        </div>
      </div>
      <main id="main" className="mx-auto w-full max-w-[1320px] flex-1 px-4 py-8 md:px-6 md:py-10">
        <Outlet context={context} />
      </main>
      <SiteFooter>
        Every number on this page comes from a stored result for commit{" "}
        <span title={repo.endSha}>{repo.endSha.slice(0, 7)}</span>. Text marked AI is checked
        against those results.
      </SiteFooter>
    </>
  );
}

function RepoNav({
  repoId,
  counts,
  hide,
}: {
  repoId: string;
  counts: Partial<Record<RepoTab, number>>;
  hide: RepoTab[];
}) {
  const path = useLocation().pathname;
  const base = repoPath(repoId);
  const under = (tab: RepoTab) => {
    const href = repoPath(repoId, tab);
    return path === href || path.startsWith(`${href}/`);
  };
  return (
    <nav aria-label="Report sections" className="-mb-px flex gap-1 overflow-x-auto">
      {TABS.filter((t) => !t.tab || !hide.includes(t.tab)).map((t) => {
        const href = repoPath(repoId, t.tab);
        const active =
          (t.tab ? under(t.tab) : path === base || path === `${base}/`) ||
          (t.also ?? []).some(under);
        const count = t.tab ? counts[t.tab] : undefined;
        return (
          <Link
            key={t.label}
            to={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm whitespace-nowrap transition-colors",
              active
                ? "border-foreground font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
              // The focus ring is drawn inside the tab: the tab row scrolls, which would cut
              // a ring drawn outside it.
              "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
            )}
          >
            {t.label}
            {count !== undefined && (
              <span
                className={cn(
                  "rounded-sm px-1 font-mono text-[10px] tabular",
                  active ? "bg-foreground text-background" : "bg-muted",
                )}
              >
                {fmt(count)}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
