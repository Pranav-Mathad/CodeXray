import { ArrowUpRight } from "lucide-react";
import { Link } from "react-router";
import { NotMeasured } from "../components/cx/badges";
import { FOCUS, cn } from "../components/cx/cn";
import { Eyebrow, StatusDot } from "../components/cx/primitives";
import { SiteFooter, SiteHeader } from "../components/cx/site-header";
import { Sparkline, markIndex } from "../components/cx/sparkline";
import { useLoaded, useTitle } from "../components/cx/use-page";
import { repoPath } from "../cx/address";
import { STATUS, STATUS_ORDER, pct } from "../cx/meta";
import type { FixFirst, RepoCard, RepoSummary } from "../cx/types";
import { loadRepoCard, loadRepoFixFirst, loadRepoSummaries } from "../data/repo";

const STEPS = [
  [
    "Read the rules",
    "Pull decisions from build checks, architecture docs and habits the code measurably keeps.",
  ],
  [
    "Check every link",
    "Resolve imports and calls into a module graph and test each rule against it, snapshot by snapshot.",
  ],
  [
    "Rank the exceptions",
    "Score by size, reach, change pressure, the rule’s authority and ease of the fix. AI reads the code only where numbers can’t decide.",
  ],
  [
    "Replay the fix",
    "Apply each proposed fix to a copy of the module map and report the loops it changes before anyone touches code.",
  ],
] as const;

export function Landing() {
  useTitle(null);
  const summaries = useLoaded<RepoSummary[]>(() => loadRepoSummaries(), "summaries");
  const all = summaries.state === "ready" ? summaries.value : [];
  const real = all.filter((r) => !r.synthetic);
  const fixtures = all.filter((r) => r.synthetic);
  const dates = [...new Set(real.map((r) => r.snapshotDate).filter((d): d is string => !!d))];

  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader />
      <main id="main" className="flex-1">
        <section className="graph-paper border-b">
          <div className="mx-auto grid max-w-[1320px] gap-10 px-4 py-16 md:px-6 md:py-24 lg:grid-cols-[1.3fr_1fr] lg:items-end">
            <div className="cx-rise flex flex-col gap-6">
              <Eyebrow>Architecture decisions · checked against the code</Eyebrow>
              <h1 className="max-w-3xl text-4xl leading-[1.05] font-semibold tracking-tight text-balance md:text-6xl">
                Your team wrote down how the code should fit together.{" "}
                <span className="text-accent">Is it still true?</span>
              </h1>
              <p className="max-w-xl text-lg leading-relaxed text-pretty text-muted-foreground">
                CodeXray measures how well a codebase keeps its own architecture decisions over
                time, before and after the team adopted AI coding tools, and tells you which
                exceptions to fix first.
              </p>
            </div>
            <div className="flex flex-col gap-3">
              <ol className="grid gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-2">
                {STEPS.map(([t, d], i) => (
                  <li
                    key={t}
                    className="cx-rise flex flex-col gap-1.5 bg-card p-4"
                    style={{ animationDelay: `${120 + i * 70}ms` }}
                  >
                    <span className="font-mono text-[11px] text-muted-foreground">
                      step {i + 1}
                    </span>
                    <span className="text-sm font-semibold">{t}</span>
                    <span className="text-xs leading-relaxed text-muted-foreground">{d}</span>
                  </li>
                ))}
              </ol>
              <p
                className="cx-rise text-xs leading-relaxed text-pretty text-muted-foreground"
                style={{ animationDelay: `${120 + STEPS.length * 70}ms` }}
              >
                Finding, counting and ranking are computed, with no AI model. An AI model writes
                prose in three places only: reading written decisions, judging the code behind an
                exception, and describing a module. Each of its sentences is checked against the
                stored facts and marked AI.
              </p>
            </div>
          </div>
        </section>

        <section
          className="mx-auto flex max-w-[1320px] flex-col gap-6 px-4 py-14 md:px-6"
          aria-labelledby="repos"
        >
          <div className="flex items-end justify-between gap-4 border-b pb-3">
            <h2 id="repos" className="text-xl font-semibold tracking-tight">
              Reports
            </h2>
            {summaries.state === "ready" && (
              <p className="font-mono text-xs text-muted-foreground">
                {real.length} {real.length === 1 ? "repository" : "repositories"}
                {dates.length === 1 && ` · snapshot ${dates[0]}`}
              </p>
            )}
          </div>
          {summaries.state === "loading" && (
            <p className="font-mono text-xs text-muted-foreground" aria-live="polite">
              Loading the list of reports…
            </p>
          )}
          {summaries.state === "failed" && (
            <p role="alert" className="text-sm">
              The list of reports could not be loaded.{" "}
              <span className="font-mono text-xs text-muted-foreground">{summaries.why}</span>
            </p>
          )}
          {summaries.state === "ready" && real.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No report of a real repository is in bundles/index.json.
            </p>
          )}
          {real.length > 0 && (
            <ul className="grid gap-5 lg:grid-cols-3">
              {real.map((r, i) => (
                <li key={r.id} className="cx-rise" style={{ animationDelay: `${i * 80}ms` }}>
                  <RepoCardView id={r.id} summary={r} />
                </li>
              ))}
            </ul>
          )}
          {fixtures.length > 0 && (
            <p className="font-mono text-[11px] text-muted-foreground">
              Synthetic fixtures, for testing the screens:{" "}
              {fixtures.map((r, i) => (
                <span key={r.id}>
                  {i > 0 && " · "}
                  <Link
                    to={repoPath(r.id)}
                    className={cn("rounded-sm underline hover:text-foreground", FOCUS)}
                  >
                    {r.label}
                  </Link>
                </span>
              ))}
            </p>
          )}
        </section>
      </main>
      <SiteFooter>Deterministic numbers, cited AI. Same commit, same report.</SiteFooter>
    </div>
  );
}

function RepoCardView({ id, summary }: { id: string; summary: RepoSummary }) {
  const card = useLoaded<RepoCard>(() => loadRepoCard(id), id);
  // Loaded after the card's own files, so the card appears without waiting for it.
  const top = useLoaded<FixFirst | null>(
    () => loadRepoCard(id).then(() => loadRepoFixFirst(id)),
    id,
  );
  const c = card.state === "ready" ? card.value : null;
  const counts = summary.statusCounts;
  const present = STATUS_ORDER.filter((s) => counts[s] > 0);
  const grain = c?.againstGrainShare ?? null;
  const rising = grain && grain.now !== null && grain.before !== null && grain.now > grain.before;
  const falling = grain && grain.now !== null && grain.before !== null && grain.now < grain.before;
  const compareDate = c ? (c.sponsorDate ?? c.beforeDate) : null;
  const langs = c
    ? c.languages.length > 3
      ? `${c.languages.slice(0, 3).join(" + ")} +${c.languages.length - 3}`
      : c.languages.join(" + ")
    : "";

  return (
    <Link
      to={repoPath(id)}
      className={cn(
        "group flex h-full flex-col gap-5 rounded-lg border bg-card p-5 transition-shadow hover:shadow-[0_1px_0_var(--border),0_12px_32px_-16px_color-mix(in_oklab,var(--foreground)_30%,transparent)]",
        FOCUS,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-lg font-semibold tracking-tight break-words">{summary.name}</span>
          <span className="flex min-h-4 flex-wrap gap-x-1.5 font-mono text-[11px] text-muted-foreground">
            {[langs, summary.snapshotDate && `snapshot ${summary.snapshotDate}`]
              .filter(Boolean)
              .map((part, i) => (
                <span key={i} className="whitespace-nowrap">
                  {i > 0 && "· "}
                  {part}
                </span>
              ))}
          </span>
        </div>
        <ArrowUpRight
          className="size-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground"
          aria-hidden
        />
      </div>

      <div className="flex min-h-[76px] items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <span
            className="text-xs text-muted-foreground"
            title="Share of links between modules that point against the main direction of dependencies."
          >
            links against the grain
          </span>
          {card.state === "failed" ? (
            <span className="font-mono text-[11px] text-muted-foreground">could not be loaded</span>
          ) : !grain ? (
            <span className="font-mono text-3xl font-semibold text-muted-foreground/40">…</span>
          ) : grain.now === null ? (
            <NotMeasured />
          ) : (
            <span className="font-mono text-3xl font-semibold tabular">{pct(grain.now)}</span>
          )}
          {grain && grain.before !== null && grain.now !== null && (
            <span
              className={cn(
                "font-mono text-[11px] tabular",
                rising ? "text-accent" : "text-muted-foreground",
              )}
              style={falling ? { color: STATUS.holding.color } : undefined}
              title={compareDate ? `Value at ${compareDate}` : undefined}
            >
              {rising ? "▲ " : falling ? "▼ " : ""}
              {rising || falling ? "from" : "unchanged from"} {pct(grain.before)}
              {compareDate && ` at ${compareDate.slice(0, 7)}`}
            </span>
          )}
        </div>
        {grain && (
          <Sparkline
            values={grain.series.map((p) => p.value)}
            mark={markIndex(
              grain.series.map((p) => p.date),
              compareDate,
            )}
            width={130}
            height={44}
            area
            color="var(--accent)"
            label={`${summary.name}: against-the-grain share at each snapshot`}
          />
        )}
      </div>

      <ul className="flex flex-wrap items-center gap-1.5">
        {present.flatMap((s) =>
          Array.from({ length: counts[s] }, (_, k) => (
            <li key={`${s}-${k}`} title={STATUS[s].label}>
              <StatusDot status={s} className="size-2.5" />
            </li>
          )),
        )}
        <li className="ml-1 text-[11px] text-muted-foreground">
          {present.length === 0
            ? "no decision checked"
            : present.map((s) => `${counts[s]} ${STATUS[s].label.toLowerCase()}`).join(" · ")}
        </li>
      </ul>

      <div className="mt-auto flex flex-col gap-1 border-t pt-4">
        <span className="font-mono text-[11px] text-muted-foreground">fix first</span>
        <span className="text-sm leading-snug text-pretty">
          {top.state === "ready" ? (
            (top.value?.title ?? "No finding was ranked in this run.")
          ) : top.state === "failed" ? (
            <span className="text-muted-foreground">could not be loaded</span>
          ) : (
            <span className="text-muted-foreground">Loading…</span>
          )}
        </span>
      </div>
    </Link>
  );
}
