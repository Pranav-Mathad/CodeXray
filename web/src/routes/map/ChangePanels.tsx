import { ArrowRight, X } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { NotMeasured } from "../../components/cx/badges";
import { FOCUS, cn } from "../../components/cx/cn";
import { type PlacedChange, offGridCounts } from "../../components/cx/map-model";
import { findingPath } from "../../cx/address";
import { SIMULATION, TYPE, fmt } from "../../cx/meta";
import type { Batch, Finding, RepoBundle } from "../../cx/types";

const closeCls = cn(
  "rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground",
  FOCUS,
);

/**
 * Why a stored simulation is not drawn on the grid, with the counts that show it. The grid
 * counts link lines between production files only (the map's module edges); the
 * simulation's cells come from its own module link counts.
 */
export function OffGridNote({ changes }: { changes: readonly PlacedChange[] }) {
  const { total, notOnGrid, otherCount } = offGridCounts(changes);
  const parts: string[] = [];
  if (otherCount > 0)
    parts.push(
      `${fmt(otherCount)} of the ${fmt(total)} changed cells start from a different count than the grid shows`,
    );
  if (notOnGrid > 0)
    parts.push(
      `${fmt(notOnGrid)} ${notOnGrid === 1 ? "names a module" : "name a module"} that is not on the grid`,
    );
  return (
    <p
      role="note"
      className="rounded-md border border-dashed border-foreground/40 bg-muted px-3 py-2 text-xs leading-relaxed"
    >
      <strong className="font-semibold">The grid is not recoloured.</strong> It counts only links
      between production files, while the simulation counted module links on a different basis
      {parts.length ? `: ${parts.join(", and ")}` : ""}. The Now colours stay; the changed cells are
      outlined with a dashed line and their counts are listed below.
    </p>
  );
}

function Stat({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-[11px] whitespace-nowrap opacity-60">{k}</dt>
      <dd className="text-xl font-semibold tabular">{v}</dd>
    </div>
  );
}

/** The stored fix batch, shown with the After view (spec.md §8.5). */
export function BatchPanel({
  repo,
  batch,
  changes,
}: {
  repo: RepoBundle;
  batch: Batch;
  changes: readonly PlacedChange[];
}) {
  return (
    <section aria-label="Simulated fix batch" className="flex flex-col gap-3">
      <div className="graph-paper flex flex-col gap-4 rounded-lg border bg-ink p-5 text-ink-foreground md:flex-row md:items-center md:justify-between">
        <div className="flex max-w-xl flex-col gap-1.5">
          <p className="font-mono text-[11px] tracking-[0.14em] uppercase opacity-60">
            Simulated fix batch
          </p>
          <p className="text-sm leading-relaxed opacity-80">
            Every cheap-loop fix whose own simulation succeeded with no new exception, applied
            together on a copy of the module map. Nothing is applied to the code.
            {batch.newExceptions.length > 0 &&
              ` The batch creates ${fmt(batch.newExceptions.length)} new ${batch.newExceptions.length === 1 ? "exception" : "exceptions"}.`}
          </p>
        </div>
        <dl className="flex shrink-0 flex-wrap gap-x-6 gap-y-3 font-mono">
          <Stat k="loops" v={`${fmt(batch.loopsBefore)}→${fmt(batch.loopsAfter)}`} />
          <Stat k="links removed" v={fmt(batch.linksRemoved)} />
          <Stat k="links added" v={fmt(batch.linksAdded)} />
          <Stat k="applied" v={fmt(batch.fixesApplied)} />
          <Stat k="skipped" v={fmt(batch.fixesSkipped)} />
        </dl>
      </div>
      {repo.matrixFixed ? (
        <p role="note" className="text-xs leading-relaxed text-muted-foreground">
          The grid is recoloured with the batch&rsquo;s stored after-counts; the cells it changed
          have a dashed outline.
        </p>
      ) : (
        <OffGridNote changes={changes} />
      )}
    </section>
  );
}

/** "Try the fix" for one finding: its stored simulation on the grid. */
export function FixPanel({
  repo,
  finding,
  changes,
  onClose,
}: {
  repo: RepoBundle;
  finding: Finding;
  changes: readonly PlacedChange[];
  onClose: () => void;
}) {
  const s = finding.simulation;
  return (
    <section
      aria-label="Simulated fix"
      className="flex flex-col gap-3 rounded-lg border bg-card p-4 md:p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-mono text-[11px] tracking-[0.14em] text-muted-foreground uppercase">
            Trying the fix · #{finding.rank} · {TYPE[finding.type].label}
          </p>
          <Link
            to={findingPath(repo.id, finding.slug)}
            className={cn(
              "inline-flex items-center gap-1 rounded-sm text-base font-medium hover:underline",
              FOCUS,
            )}
          >
            {finding.title} <ArrowRight className="size-3.5 shrink-0" aria-hidden />
          </Link>
          {s && <p className="text-sm text-muted-foreground">{SIMULATION[s.kind].long}</p>}
        </div>
        <button
          type="button"
          onClick={onClose}
          className={closeCls}
          aria-label="Stop showing the fix"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
      {s?.simulated ? (
        <>
          <dl className="flex flex-wrap gap-x-6 gap-y-2 font-mono text-xs">
            <div className="flex gap-1.5">
              <dt className="text-muted-foreground">loops</dt>
              <dd className="font-semibold tabular">
                {s.loopsBefore === null || s.loopsAfter === null ? (
                  <NotMeasured />
                ) : (
                  `${fmt(s.loopsBefore)} → ${fmt(s.loopsAfter)}`
                )}
              </dd>
            </div>
            <div className="flex gap-1.5">
              <dt className="text-muted-foreground">links removed</dt>
              <dd className="font-semibold tabular">{fmt(s.linksRemoved)}</dd>
            </div>
            <div className="flex gap-1.5">
              <dt className="text-muted-foreground">links added</dt>
              <dd className="font-semibold tabular">{fmt(s.linksAdded)}</dd>
            </div>
            <div className="flex gap-1.5">
              <dt className="text-muted-foreground">new exceptions</dt>
              <dd className="font-semibold tabular">{fmt(s.newExceptions.length)}</dd>
            </div>
          </dl>
          {s.onGrid ? (
            <p role="note" className="text-xs leading-relaxed text-muted-foreground">
              The grid is redrawn with the simulation&rsquo;s after-counts; the cells it changed
              have a dashed outline. Nothing is applied to the code.
            </p>
          ) : (
            <OffGridNote changes={changes} />
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          This finding has no stored simulation, so the grid shows Now.
        </p>
      )}
    </section>
  );
}

/** The finding whose cells are brought forward on the grid. */
export function FindingBanner({
  repo,
  finding,
  cellsOnGrid,
  onTryFix,
  onClose,
  trying,
}: {
  repo: RepoBundle;
  finding: Finding;
  cellsOnGrid: number;
  onTryFix: () => void;
  onClose: () => void;
  trying: boolean;
}) {
  const s = finding.simulation;
  const canTry = !!s?.simulated && s.cellChanges.length > 0;
  return (
    <section
      aria-label="Highlighted finding"
      className="flex flex-col gap-3 rounded-lg border border-foreground/30 bg-card p-4 md:flex-row md:items-center md:justify-between"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <p className="font-mono text-[11px] tracking-[0.14em] text-muted-foreground uppercase">
          Finding #{finding.rank} · {TYPE[finding.type].label}
        </p>
        <Link
          to={findingPath(repo.id, finding.slug)}
          className={cn(
            "inline-flex items-center gap-1 rounded-sm text-base font-medium hover:underline",
            FOCUS,
          )}
        >
          {finding.title} <ArrowRight className="size-3.5 shrink-0" aria-hidden />
        </Link>
        <p className="text-xs text-muted-foreground">
          {cellsOnGrid > 0
            ? `${fmt(cellsOnGrid)} ${cellsOnGrid === 1 ? "cell" : "cells"} of this finding ${cellsOnGrid === 1 ? "is" : "are"} brought forward; the rest of the grid is dimmed.`
            : "This finding has no cell between two modules on the grid."}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {canTry ? (
          <button
            type="button"
            onClick={onTryFix}
            aria-pressed={trying}
            className={cn(
              "rounded-md border px-3 py-1.5 text-sm font-medium",
              trying ? "bg-foreground text-background" : "hover:bg-muted",
              FOCUS,
            )}
          >
            {trying ? "Showing the fix" : "Try the fix"}
          </button>
        ) : (
          <span className="font-mono text-[11px] text-muted-foreground">
            {s ? SIMULATION[s.kind].short : SIMULATION["not-simulated"].short}
          </span>
        )}
        <button
          type="button"
          onClick={onClose}
          className={closeCls}
          aria-label="Stop highlighting the finding"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
    </section>
  );
}

const nameOf = (repo: RepoBundle, id: string, i: number | null) =>
  i !== null ? repo.modules[i]!.name : id.replace(/^M:/, "");

/** Every stored cell change with the simulation's own counts. */
export function ChangeList({
  repo,
  changes,
  onPick,
  title,
}: {
  repo: RepoBundle;
  changes: readonly PlacedChange[];
  onPick: (cell: [number, number]) => void;
  title: string;
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">
        {title}{" "}
        <span className="font-mono text-xs text-muted-foreground">{fmt(changes.length)}</span>
      </h3>
      <div className="max-h-[420px] overflow-auto rounded-lg border bg-card">
        <table className="w-full min-w-[520px] table-fixed text-left font-mono text-xs">
          <colgroup>
            <col />
            <col className="w-36" />
            <col className="w-32" />
          </colgroup>
          <thead className="sticky top-0 bg-card text-[11px] text-muted-foreground">
            <tr className="border-b">
              <th scope="col" className="px-3 py-2 font-normal">
                cell
              </th>
              <th scope="col" className="px-3 py-2 text-right font-normal">
                simulation
              </th>
              <th scope="col" className="px-3 py-2 text-right font-normal">
                grid now
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {changes.map((c) => {
              const on = c.i !== null && c.j !== null;
              const label = (
                <>
                  {nameOf(repo, c.src, c.i)} <span className="text-muted-foreground">→</span>{" "}
                  {nameOf(repo, c.dst, c.j)}
                </>
              );
              return (
                <tr key={`${c.src}~${c.dst}`}>
                  <td className="px-3 py-1.5">
                    {on ? (
                      <button
                        type="button"
                        onClick={() => onPick([c.i!, c.j!])}
                        title={`${c.src} → ${c.dst}`}
                        className={cn(
                          "block max-w-full truncate rounded-sm text-left hover:underline",
                          FOCUS,
                        )}
                      >
                        {label}
                      </button>
                    ) : (
                      <span
                        className="block truncate text-muted-foreground"
                        title={`${c.src} → ${c.dst}`}
                      >
                        {label}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-1.5 text-right whitespace-nowrap tabular">
                    {fmt(c.before)} → {fmt(c.after)}
                  </td>
                  <td className="px-3 py-1.5 text-right whitespace-nowrap text-muted-foreground tabular">
                    {c.gridCount === null ? "not on the grid" : fmt(c.gridCount)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
