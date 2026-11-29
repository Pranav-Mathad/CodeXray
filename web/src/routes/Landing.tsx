import { ArrowUpRight } from "lucide-react";
import { Link } from "react-router";
import { FOCUS, cn } from "../components/cx/cn";
import { SiteFooter, SiteHeader } from "../components/cx/site-header";
import { Sparkline, markIndex } from "../components/cx/sparkline";
import { useLoaded, useTitle } from "../components/cx/use-page";
import { repoPath } from "../cx/address";
import { STATUS, STATUS_ORDER, pct } from "../cx/meta";
import type { FixFirst, RepoCard, RepoSummary } from "../cx/types";
import { loadRepoCard, loadRepoFixFirst, loadRepoSummaries } from "../data/repo";
import { ImportBox } from "./landing/ImportBox";

/** The pipeline's seven stages, split into the computed ones and those that carry AI text. */
const COMPUTED = [
  ["Repository", "Reads the full history and records which commit last wrote each line."],
  ["Parse", "Reads every file and resolves imports and calls into links between files."],
  ["Model", "Groups the files into modules and stores the module map for each snapshot."],
  ["Visualize", "Draws the module grid, ordered so that normal dependencies fall on one side."],
  [
    "Analyze",
    "Checks each decision against the links, snapshot by snapshot, and lists the exceptions.",
  ],
] as const;

const WITH_AI = [
  [
    "LLM Judge",
    "An AI model reads decision documents, judges the shown findings and describes modules. Its text is checked against the stored facts.",
  ],
  [
    "Explain",
    "Ranks the findings by arithmetic alone and shows the model's text beside them, marked AI.",
  ],
] as const;

export function Landing() {
  useTitle(null);
  const summaries = useLoaded<RepoSummary[]>(() => loadRepoSummaries(), "summaries");
  const all = summaries.state === "ready" ? summaries.value : [];
  const real = all.filter((r) => !r.synthetic);
  const dates = [...new Set(real.map((r) => r.snapshotDate).filter((d): d is string => !!d))];

  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader />
      <main id="main" className="flex-1">
        <div className="mx-auto flex max-w-[1320px] flex-col gap-8 px-4 pt-10 pb-14 md:px-6">
          <header className="flex max-w-3xl flex-col gap-3">
            <h1 className="text-3xl leading-tight font-semibold tracking-tight text-balance">
              Which architecture problems to fix first, with the code behind each
            </h1>
            <p className="max-w-2xl text-base leading-relaxed text-pretty text-muted-foreground">
              CodeXray checks a repository against its architecture decisions and ranks the
              exceptions it finds. Each finding links to its place on the module map and to the
              lines of code.
            </p>
          </header>

          <section className="flex flex-col gap-4" aria-labelledby="repos">
            <div className="flex items-end justify-between gap-4 border-b pb-2">
              <h2 id="repos" className="text-lg font-semibold tracking-tight">
                Repositories
              </h2>
              {dates.length === 1 && (
                <p className="font-mono text-xs text-muted-foreground">snapshot {dates[0]}</p>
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
              <ul className="grid gap-4 lg:grid-cols-3">
                {real.map((r) => (
                  <li key={r.id}>
                    <RepoCardView id={r.id} summary={r} />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <ImportBox />

          <section className="flex flex-col gap-4 pt-4" aria-labelledby="how">
            <h2 id="how" className="border-b pb-2 text-lg font-semibold tracking-tight">
              How it works
            </h2>
            <div className="grid gap-6 lg:grid-cols-[5fr_2fr]">
              <StageGroup title="Computed, no AI model" stages={COMPUTED} from={1} />
              <StageGroup
                title="With AI model text, on top of the stored facts"
                stages={WITH_AI}
                from={COMPUTED.length + 1}
              />
            </div>
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}

function StageGroup({
  title,
  stages,
  from,
}: {
  title: string;
  stages: readonly (readonly [string, string])[];
  from: number;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <p className="text-xs text-muted-foreground">{title}</p>
      <ol
        className={cn(
          "grid gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-2",
          stages.length > 2 ? "lg:grid-cols-5" : "lg:grid-cols-2",
        )}
      >
        {stages.map(([name, text], i) => (
          <li key={name} className="flex flex-col gap-1 bg-card p-4">
            <span className="font-mono text-[11px] text-muted-foreground tabular">{from + i}</span>
            <span className="text-sm font-semibold">{name}</span>
            <span className="text-xs leading-relaxed text-pretty text-muted-foreground">
              {text}
            </span>
          </li>
        ))}
      </ol>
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
  const checked = present.reduce((n, s) => n + counts[s], 0);
  const grain = c?.againstGrainShare ?? null;
  const now = grain?.now ?? null;
  const before = grain?.before ?? null;
  const compareDate = c ? (c.sponsorDate ?? c.beforeDate) : null;
  const langs = c
    ? c.languages.length > 3
      ? `${c.languages.slice(0, 3).join(" + ")} +${c.languages.length - 3}`
      : c.languages.join(" + ")
    : "";

  return (
    <Link
      to={repoPath(id, "journeys")}
      className={cn(
        "group flex h-full flex-col gap-4 rounded-lg border bg-card p-5 transition-colors hover:border-foreground/40",
        FOCUS,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="font-semibold tracking-tight break-words">{summary.name}</span>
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
          className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground"
          aria-hidden
        />
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">Fix first</span>
        <span className="text-base leading-snug font-medium text-pretty">
          {top.state === "ready" ? (
            (top.value?.title ?? "No finding was ranked in this run.")
          ) : top.state === "failed" ? (
            <span className="font-normal text-muted-foreground">could not be loaded</span>
          ) : (
            <span className="font-normal text-muted-foreground">Loading…</span>
          )}
        </span>
      </div>

      <p className="text-xs text-muted-foreground">
        {checked === 0
          ? "No decision checked."
          : `${checked} ${checked === 1 ? "decision" : "decisions"} checked: ${present
              .map((s) => `${counts[s]} ${STATUS[s].label.toLowerCase()}`)
              .join(", ")}`}
      </p>

      {card.state === "failed" && (
        <p className="mt-auto border-t pt-3 font-mono text-[11px] text-muted-foreground">
          The rest of this card could not be loaded.
        </p>
      )}
      {grain && now !== null && (
        <div className="mt-auto flex items-end justify-between gap-4 border-t pt-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span
              className="text-xs text-muted-foreground"
              title="Share of links between modules that point against the main direction of dependencies."
            >
              links against the main dependency direction
            </span>
            <span className="flex flex-wrap items-baseline gap-x-2 font-mono tabular">
              <span className="text-sm font-semibold">{pct(now)}</span>
              {before !== null && (
                <span
                  className="text-[11px] text-muted-foreground"
                  title={compareDate ? `Value at ${compareDate}` : undefined}
                >
                  {now === before ? "unchanged from" : "from"} {pct(before)}
                  {compareDate && ` at ${compareDate.slice(0, 7)}`}
                </span>
              )}
            </span>
          </div>
          {grain.series.length > 1 && (
            <Sparkline
              values={grain.series.map((p) => p.value)}
              mark={markIndex(
                grain.series.map((p) => p.date),
                compareDate,
              )}
              width={96}
              height={28}
              color="var(--muted-foreground)"
              label={`${summary.name}: share of links against the main dependency direction at each snapshot`}
            />
          )}
        </div>
      )}
    </Link>
  );
}
