import type { ReactNode } from "react";
import { Link } from "react-router";
import { repoPath } from "../../cx/address";
import { STATUS } from "../../cx/meta";
import type { RepoSummary } from "../../cx/types";
import { loadRepoSummaries } from "../../data/repo";
import { FOCUS, cn } from "./cn";
import { Logo } from "./primitives";
import { useLoaded } from "./use-page";

const shortName = (name: string) => name.slice(name.lastIndexOf("/") + 1);

/**
 * The top bar: logo, one button per real repository in the order of `bundles/index.json`,
 * and the synthetic bundles as a small, secondary group at the end.
 */
export function SiteHeader({ current }: { current?: string }) {
  const summaries = useLoaded<RepoSummary[]>(() => loadRepoSummaries(), "summaries");
  const all = summaries.state === "ready" ? summaries.value : [];
  const real = all.filter((r) => !r.synthetic);
  const fixtures = all.filter((r) => r.synthetic);
  return (
    <header className="border-b bg-background">
      <div className="mx-auto flex min-h-12 max-w-[1320px] flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2 md:flex-nowrap md:py-0 md:px-6">
        <Link
          to="/"
          className={cn(
            "flex shrink-0 items-center gap-2 rounded-sm font-semibold tracking-tight",
            FOCUS,
          )}
        >
          <Logo />
          CodeXray
        </Link>
        <nav
          aria-label="Repositories"
          className="flex min-w-0 flex-wrap items-center gap-1 py-1 text-sm"
        >
          {real.map((r) => (
            <Link
              key={r.id}
              to={repoPath(r.id)}
              title={r.name}
              aria-current={current === r.id ? "true" : undefined}
              className={cn(
                "rounded-md px-2 py-1 whitespace-nowrap transition-colors",
                current === r.id
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
                FOCUS,
              )}
            >
              {shortName(r.name)}
            </Link>
          ))}
          {fixtures.length > 0 && (
            <span className="flex items-center gap-1 border-l pl-3 sm:ml-2">
              <span className="font-mono text-[10px] tracking-[0.14em] text-muted-foreground/80 uppercase">
                fixtures
              </span>
              {fixtures.map((r) => (
                <Link
                  key={r.id}
                  to={repoPath(r.id)}
                  title={r.label}
                  aria-current={current === r.id ? "true" : undefined}
                  className={cn(
                    "rounded-sm px-1.5 py-0.5 font-mono text-[11px] whitespace-nowrap transition-colors",
                    current === r.id
                      ? "bg-foreground text-background"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    FOCUS,
                  )}
                >
                  {r.id}
                </Link>
              ))}
            </span>
          )}
        </nav>
        <div className="ml-auto hidden shrink-0 items-center gap-2 font-mono text-[11px] text-muted-foreground md:flex">
          <span
            className="size-1.5 rounded-full"
            style={{ background: STATUS.holding.color }}
            aria-hidden
          />
          pipeline v1 · offline, deterministic
        </div>
      </div>
    </header>
  );
}

/** The bottom line of every page: what the numbers rest on, and the project credit. */
export function SiteFooter({ children }: { children: ReactNode }) {
  return (
    <footer className="border-t">
      <div className="mx-auto flex max-w-[1320px] flex-col gap-2 px-4 py-5 font-mono text-[11px] text-muted-foreground md:flex-row md:justify-between md:px-6">
        <p>{children}</p>
        <p>CodeXray · CHECK24 × hackaTUM</p>
      </div>
    </footer>
  );
}

/** A page outside any repository: header, content, footer. */
export function SitePage({ children, current }: { children: ReactNode; current?: string }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader current={current} />
      <main id="main" className="mx-auto w-full max-w-[1320px] flex-1 px-4 py-8 md:px-6 md:py-10">
        {children}
      </main>
      <SiteFooter>Deterministic numbers, cited AI. Same commit, same report.</SiteFooter>
    </div>
  );
}
