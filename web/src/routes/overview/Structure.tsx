import { AiBadge, ComputedMark } from "../../components/cx/badges";
import { OverviewMap } from "../../components/cx/overview-map";
import { SectionHead } from "../../components/cx/primitives";
import { fmt } from "../../cx/meta";
import type { ModuleInfo, RepoBundle } from "../../cx/types";

/** How many modules the structure list shows. */
const MODULES_SHOWN = 8;
/** How many the report's short list shows. */
const MODULES_SHORT = 6;

/** The module's number as the Map's axes show it. */
const pad = (i: number, n: number) => String(i + 1).padStart(n >= 100 ? 3 : 2, "0");

const links = (m: ModuleInfo) => (m.linksIn ?? 0) + (m.linksOut ?? 0);

/** Production modules at the end snapshot that have at least one link, largest first. */
function mainModules(repo: RepoBundle): ModuleInfo[] {
  return repo.modules
    .filter((m) => m.presentAtEnd && m.kind === "production" && links(m) > 0)
    .sort((a, b) => (b.loc ?? -1) - (a.loc ?? -1) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function Stat({ value, label }: { value: number | null; label: string }) {
  if (value === null) return null;
  return (
    <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
      <span className="text-foreground tabular">{fmt(value)}</span>
      <span>{label}</span>
    </span>
  );
}

function Caption({ shown, total }: { shown: number; total: number }) {
  if (total === 0) return <>No production module with links is stored in this run.</>;
  if (shown === total)
    return (
      <>
        {total === 1
          ? "The one production module with links."
          : `The ${fmt(total)} production modules with links, largest first.`}
      </>
    );
  return (
    <>
      The {fmt(shown)} largest of {fmt(total)} production modules with links.
    </>
  );
}

/** The main modules beside the small map, so a new reader sees the parts and their links. */
export function Structure({ repo }: { repo: RepoBundle }) {
  const all = mainModules(repo);
  const shown = all.slice(0, MODULES_SHOWN);
  const n = repo.modules.length;
  return (
    <section className="flex flex-col gap-6" aria-labelledby="structure">
      <SectionHead title="The main modules and how they connect" id="structure" />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-10 xl:grid-cols-[minmax(0,1fr)_auto]">
        <div className="flex min-w-0 flex-col gap-3">
          <p className="flex flex-wrap items-center gap-2 text-xs leading-relaxed text-muted-foreground">
            <Caption shown={shown.length} total={all.length} /> Numbers match the map.{" "}
            <ComputedMark />
          </p>
          {shown.length > 0 && (
            <ol className="flex flex-col divide-y border-y">
              {shown.map((m) => (
                <li
                  key={m.id}
                  className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 py-3"
                >
                  <span className="pt-px font-mono text-xs text-muted-foreground/70 tabular">
                    {pad(m.index, n)}
                  </span>
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="truncate font-mono text-sm font-medium" title={m.path}>
                      {m.name}
                    </span>
                    {m.description && (
                      <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
                        {m.description.source === "ai" ? (
                          <AiBadge className="mr-1.5 align-middle" />
                        ) : (
                          <ComputedMark className="mr-1.5 align-middle" />
                        )}
                        {m.description.text}
                      </p>
                    )}
                    <p className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[11px] text-muted-foreground">
                      <Stat value={m.loc} label="lines" />
                      <Stat value={m.linksIn} label="links in" />
                      <Stat value={m.linksOut} label="links out" />
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
        <div className="xl:w-[460px]">
          <OverviewMap repo={repo} />
        </div>
      </div>
    </section>
  );
}

/** The report's short list: the six largest modules, what each does, and how linked it is. */
export function MainModules({ repo }: { repo: RepoBundle }) {
  const all = mainModules(repo);
  const shown = all.slice(0, MODULES_SHORT);
  if (shown.length === 0) return null;
  return (
    <ol className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border bg-border md:grid-cols-2">
      {shown.map((m) => (
        <li key={m.id} className="flex min-w-0 flex-col gap-1.5 bg-card p-4">
          <div className="flex items-baseline justify-between gap-3">
            <span className="truncate font-mono text-sm font-semibold" title={m.path}>
              {m.name}
            </span>
            <span className="shrink-0 font-mono text-xs text-muted-foreground tabular">
              {m.loc !== null ? `${fmt(Math.round(m.loc / 1000))}k lines` : ""}
            </span>
          </div>
          {m.description && (
            <p className="line-clamp-2 text-sm leading-relaxed text-pretty text-muted-foreground">
              {m.description.source === "ai" && <AiBadge className="mr-1.5 align-middle" />}
              {m.description.text}
            </p>
          )}
          <p className="mt-auto flex flex-wrap gap-x-4 font-mono text-[11px] text-muted-foreground">
            <Stat value={m.linksIn} label="links in" />
            <Stat value={m.linksOut} label="links out" />
          </p>
        </li>
      ))}
    </ol>
  );
}
