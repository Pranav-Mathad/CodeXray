import { ArrowRight } from "lucide-react";
import { Link } from "react-router";
import { AiBadge, ComputedMark, NotMeasured } from "../components/cx/badges";
import { FOCUS, cn } from "../components/cx/cn";
import { Eyebrow, Panel, SectionHead } from "../components/cx/primitives";
import { SeriesChart } from "../components/cx/series-chart";
import { useTitle } from "../components/cx/use-page";
import { findingPath } from "../cx/address";
import { fmt, hostLink, pct } from "../cx/meta";
import type { RepoBundle, StructuralEvent } from "../cx/types";
import { Drift } from "./change/drift";
import { LabelChip, StructuralEvents, labelCounts } from "./change/events";
import { ShowMoreButton, useShowMore } from "./decisions/show-more";
import { useRepo } from "./RepoLayout";

/** Hotspots and new links shown before "Show all". */
const FIRST = 8;

const pathLinkCls = cn("rounded-sm hover:underline decoration-border underline-offset-2", FOCUS);

/** The Change screen: before and after the comparison date (spec.md §12), descriptive only. */
export function Change() {
  const repo = useRepo();
  useTitle(`Change · ${repo.name}`);
  return (
    <div className="flex flex-col gap-14">
      <Header repo={repo} />
      <Note repo={repo} />
      <Drift repo={repo} />
      <StructuralEvents repo={repo} />
      <div className="grid gap-12 lg:grid-cols-2">
        <Hotspots repo={repo} />
        <NewLinks repo={repo} />
      </div>
      <AiRisk repo={repo} />
    </div>
  );
}

function Header({ repo }: { repo: RepoBundle }) {
  const series = repo.aiShareSeries;
  return (
    <div
      className={cn(
        "grid gap-8 lg:items-end",
        series ? "lg:grid-cols-[1fr_380px]" : "lg:grid-cols-1",
      )}
    >
      <div className="flex max-w-3xl flex-col gap-3">
        <Eyebrow>Change</Eyebrow>
        <h2 className="text-3xl font-semibold tracking-tight text-balance">
          What changed in the structure before and after the comparison date, and whether it was
          planned.
        </h2>
        <dl className="flex flex-col gap-1 leading-relaxed text-muted-foreground">
          <div className="flex flex-wrap gap-x-2">
            <dt>Comparison date:</dt>
            <dd className="font-mono text-foreground tabular">
              {repo.sponsorDate ?? <NotMeasured />}
            </dd>
          </div>
          <div className="flex flex-wrap gap-x-2">
            <dt>Detected adoption date:</dt>
            <dd className="font-mono text-foreground tabular">
              {repo.adoptionDate ?? (
                <span className="text-muted-foreground italic">not detected in this run</span>
              )}
            </dd>
          </div>
          {repo.adoptionEvidence && (
            <div className="flex flex-wrap items-baseline gap-x-2">
              <dt>Adoption evidence:</dt>
              <dd className="text-foreground">{repo.adoptionEvidence}</dd>
            </div>
          )}
        </dl>
      </div>
      {series && (
        <Panel className="flex flex-col gap-2 p-4">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-xs font-medium">Share of commits with an explicit AI marker</p>
            {series.length > 0 && (
              <p className="font-mono text-lg font-semibold tabular">
                {pct(series.at(-1)!.value, 0)}
              </p>
            )}
          </div>
          <SeriesChart
            series={series}
            sponsorDate={repo.sponsorDate}
            adoptionDate={repo.adoptionDate}
            height={56}
            domain={[0, Math.max(...series.map((p) => p.value), 0.1)]}
            label="Share of commits with an explicit AI marker"
          />
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Markers are a lower bound: a commit without one has no AI signal, nothing more.
          </p>
        </Panel>
      )}
    </div>
  );
}

/** One sentence naming the AI-marker comparisons this bundle does not hold; null when it holds both. */
function missingAiData(repo: RepoBundle): string | null {
  const gaps: string[] = [];
  if (repo.aiShareSeries === null) gaps.push("no series of AI-marked commits over time");
  if (repo.aiRisk === null) gaps.push("no comparison of AI-marked and no-signal changes by size");
  if (gaps.length === 0) return null;
  return `This report holds ${gaps.join(" and ")}.`;
}

function Note({ repo }: { repo: RepoBundle }) {
  const missing = missingAiData(repo);
  return (
    <aside
      role="note"
      aria-label="How to read this page"
      className="-mt-6 flex max-w-4xl flex-col gap-1 rounded-lg border border-dashed px-4 py-3 text-sm"
    >
      <p className="font-medium">Descriptive, not causal.</p>
      <p className="leading-relaxed text-muted-foreground">
        This page describes what changed between dates. Three repositories with no comparison group
        cannot show cause, so no change here is attributed to AI tools. Code without an explicit AI
        marker is counted as no AI signal, and marked changes are a lower bound.
        {missing && ` ${missing}`}
      </p>
    </aside>
  );
}

function Hotspots({ repo }: { repo: RepoBundle }) {
  const { shown, all, toggle } = useShowMore(repo.hotspots, FIRST);
  const maxZ = Math.max(...repo.hotspots.map((h) => h.z), 1);
  return (
    <section className="flex min-w-0 flex-col gap-4" aria-labelledby="hotspots">
      <SectionHead
        eyebrow="Emerging hotspots"
        title="Files changing faster than they used to"
        id="hotspots"
      />
      <div className="flex flex-col gap-1 text-xs leading-relaxed text-muted-foreground">
        <p>
          Rule: z = (recent − prior) ÷ √(prior + 1) of at least 3, with at least 2 changes per month
          recently; new files and restructuring commits are left out.
        </p>
        <p>
          <span className="font-mono text-foreground">recent</span>: changes in the last 3 months.{" "}
          <span className="font-mono text-foreground">prior</span>: expected changes in 3 months,
          from the months before. The bar is z.
        </p>
      </div>
      {repo.hotspots.length === 0 ? (
        <p className="text-sm text-muted-foreground">No file met the rule in this run.</p>
      ) : (
        <>
          <ul id="hotspot-list" className="flex flex-col divide-y">
            {shown.map((h) => {
              const parts = h.path.split("/");
              const file = parts.pop() ?? h.path;
              const dir = parts.join("/");
              const href = hostLink(repo, h.path);
              return (
                <li key={h.nodeId} className="flex flex-col gap-1 py-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate font-mono text-xs font-medium" title={h.path}>
                      {href ? (
                        <a href={href} target="_blank" rel="noreferrer" className={pathLinkCls}>
                          {file}
                        </a>
                      ) : (
                        file
                      )}
                    </span>
                    <span className="shrink-0 font-mono text-xs whitespace-nowrap tabular">
                      <span className="text-muted-foreground">prior</span> {h.prior.toFixed(2)}{" "}
                      <ArrowRight className="inline size-3" aria-hidden />{" "}
                      <span className="text-muted-foreground">recent</span>{" "}
                      <span className="font-semibold">{fmt(h.recent)}</span>
                    </span>
                  </div>
                  {dir && (
                    <span
                      className="truncate font-mono text-[10px] text-muted-foreground"
                      title={h.path}
                    >
                      {dir}/
                    </span>
                  )}
                  <div className="flex items-center gap-3">
                    <span className="max-w-[45%] truncate font-mono text-[10px] text-muted-foreground">
                      {h.moduleName ?? "no module"}
                    </span>
                    <span className="h-1 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden>
                      <span
                        className="block h-full rounded-full bg-foreground/70"
                        style={{ width: `${(h.z / maxZ) * 100}%` }}
                      />
                    </span>
                    <span className="font-mono text-[10px] text-muted-foreground tabular">
                      z {h.z.toFixed(1)}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
          <ShowMoreButton
            total={repo.hotspots.length}
            first={FIRST}
            all={all}
            onToggle={toggle}
            noun="hotspots"
            controls="hotspot-list"
          />
        </>
      )}
    </section>
  );
}

/** Source and target module of a link event, read from its id ("...M:<src>-><dst>"), by short name. */
function linkEnds(repo: RepoBundle, e: StructuralEvent): [string, string] | null {
  const m = /(M:.*?)-?>(M:.*)$/.exec(e.id);
  if (!m) return null;
  const name = (id: string) =>
    repo.modules.find((x) => x.id === id)?.name ?? id.slice(id.indexOf(":") + 1);
  return [name(m[1]!), name(m[2]!)];
}

function NewLinks({ repo }: { repo: RepoBundle }) {
  const added = repo.events.filter((e) => e.kind === "link_added");
  const { shown, all, toggle } = useShowMore(added, FIRST);
  const c = labelCounts(added);
  const plan = repo.linkChanges && {
    expected_found: repo.linkChanges.filter((l) => l.label === "expected_found").length,
    found_not_expected: repo.linkChanges.filter((l) => l.label === "found_not_expected").length,
    expected_missing: repo.linkChanges.filter((l) => l.label === "expected_missing").length,
  };
  return (
    <section className="flex min-w-0 flex-col gap-4" aria-labelledby="new-links">
      <SectionHead
        eyebrow="New cross-module links"
        title={`Module links that were not there at ${repo.beforeDate}`}
        id="new-links"
      />
      <div className="flex flex-col gap-1 text-xs leading-relaxed text-muted-foreground">
        <p>
          {fmt(added.length)} new {added.length === 1 ? "link" : "links"} between modules:{" "}
          {fmt(c.planned)} planned, {fmt(c.none)} with no stated intent. Each one's evidence is
          listed under structural events.
        </p>
        {plan && (
          <p>
            Against the written plan, by module pair: {fmt(plan.expected_found)} expected and found,{" "}
            {fmt(plan.found_not_expected)} found but not expected, {fmt(plan.expected_missing)}{" "}
            expected but missing.
          </p>
        )}
      </div>
      {added.length === 0 ? (
        <p className="text-sm text-muted-foreground">No new link between modules in this run.</p>
      ) : (
        <>
          <ul id="new-link-list" className="flex flex-col divide-y">
            {shown.map((e) => {
              const ends = linkEnds(repo, e);
              return (
                <li key={e.id} className="flex items-center justify-between gap-3 py-3">
                  <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5 font-mono text-xs">
                    {ends ? (
                      <>
                        <span className="[overflow-wrap:anywhere]">{ends[0]}</span>
                        <ArrowRight
                          className="size-3 shrink-0 text-muted-foreground"
                          aria-label="uses"
                        />
                        <span className="[overflow-wrap:anywhere]">{ends[1]}</span>
                      </>
                    ) : (
                      <span className="[overflow-wrap:anywhere]">{e.id}</span>
                    )}
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <LabelChip label={e.label} />
                    {e.source === "ai" ? <AiBadge /> : null}
                  </span>
                </li>
              );
            })}
          </ul>
          <ShowMoreButton
            total={added.length}
            first={FIRST}
            all={all}
            onToggle={toggle}
            noun="new links"
            controls="new-link-list"
          />
        </>
      )}
    </section>
  );
}

function AiRisk({ repo }: { repo: RepoBundle }) {
  const sponsor = repo.sponsorDate ?? repo.beforeDate;
  return (
    <section
      className="flex flex-col gap-10"
      aria-labelledby={repo.aiRisk ? "ai-risk" : "per-finding"}
    >
      {repo.aiRisk && (
        <div className="flex flex-col gap-4">
          <SectionHead
            eyebrow="AI-marked against no signal"
            title="Exceptions per change, compared within size bands"
            id="ai-risk"
            aside="Markers are a lower bound: a change without one has no AI signal."
          />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b text-left font-mono text-[11px] text-muted-foreground">
                  <th className="py-2 pr-4 font-normal">change size</th>
                  <th className="py-2 pr-4 font-normal">AI-marked</th>
                  <th className="py-2 pr-4 font-normal">no signal</th>
                </tr>
              </thead>
              <tbody>
                {repo.aiRisk.map((r) => (
                  <tr key={r.band} className="border-b last:border-0">
                    <td className="py-3 pr-4 font-mono text-xs">{r.band}</td>
                    <td className="py-3 pr-4 font-mono text-xs tabular">
                      {r.aiMarked.toFixed(3)}{" "}
                      <span className="text-muted-foreground">n={fmt(r.aiCount)}</span>
                    </td>
                    <td className="py-3 pr-4 font-mono text-xs tabular">
                      {r.noSignal.toFixed(3)}{" "}
                      <span className="text-muted-foreground">n={fmt(r.noSignalCount)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-4">
        <SectionHead
          eyebrow="Per finding"
          title="When the lines behind each top finding last changed"
          id="per-finding"
          aside={<ComputedMark />}
        />
        <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground">
          Each evidence line is credited to the last change that touched it, which is not always the
          change that first wrote it. The marked share counts explicit AI markers only, so it is a
          lower bound.
        </p>
        {repo.findings.length === 0 ? (
          <p className="text-sm text-muted-foreground">No finding was ranked in this run.</p>
        ) : (
          <Panel className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b text-left font-mono text-[11px] text-muted-foreground">
                  <th scope="col" className="px-4 py-2.5 font-normal">
                    rank
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-normal">
                    finding
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right font-normal">
                    lines last changed after {sponsor}
                  </th>
                  <th scope="col" className="px-4 py-2.5 text-right font-normal">
                    lines with an AI marker (lower bound)
                  </th>
                </tr>
              </thead>
              <tbody>
                {repo.findings.map((f) => (
                  <tr key={f.id} className="border-b last:border-0">
                    <td className="px-4 py-3 font-mono text-xs text-muted-foreground tabular">
                      {f.rank}
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        to={findingPath(repo.id, f.slug)}
                        className={cn("rounded-sm leading-snug hover:underline", FOCUS)}
                      >
                        {f.title}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular">
                      {pct(f.origin.linesAfter, 0)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular">
                      {pct(f.origin.linesAiMarked, 0)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        )}
      </div>
    </section>
  );
}
