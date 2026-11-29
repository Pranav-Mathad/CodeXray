import { X } from "lucide-react";
import { AiBadge, ComputedMark } from "../../components/cx/badges";
import { FOCUS, cn } from "../../components/cx/cn";
import { Prose } from "../../components/cx/primitives";
import { fmt } from "../../cx/meta";
import type { ModuleInfo, RepoBundle } from "../../cx/types";

const pad = (i: number, n: number) => String(i + 1).padStart(n >= 100 ? 3 : 2, "0");

function Source({ source }: { source: "ai" | "computed" }) {
  return source === "ai" ? <AiBadge /> : <ComputedMark />;
}

/**
 * The numbered module list; picking a module highlights its row and column. Modules that
 * exist only at the before date are listed only when `beforeOnly` is set.
 */
export function ModulePanel({
  repo,
  picked,
  onPick,
  beforeOnly,
}: {
  repo: RepoBundle;
  picked: number | null;
  onPick: (index: number | null) => void;
  beforeOnly: boolean;
}) {
  const n = repo.modules.length;
  const m = picked === null ? null : (repo.modules[picked] ?? null);
  const listed = repo.modules
    .map((mm, i) => ({ mm, i }))
    .filter(({ mm }) => beforeOnly || mm.presentAtEnd);
  return (
    <section aria-label="Modules" className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      {m ? (
        <ModuleCard repo={repo} m={m} n={n} onClose={() => onPick(null)} />
      ) : (
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-medium">Modules</h3>
          <p className="text-xs leading-relaxed text-muted-foreground">
            The numbers match the grid. Pick a module to highlight its row and column.
          </p>
        </div>
      )}
      <ul className="-mx-1 flex max-h-[60vh] flex-col overflow-y-auto">
        {listed.map(({ mm, i }) => (
          <li key={mm.id}>
            <button
              type="button"
              onClick={() => onPick(picked === i ? null : i)}
              aria-pressed={picked === i}
              title={mm.path}
              className={cn(
                "flex w-full flex-col gap-0.5 rounded px-1.5 py-1.5 text-left hover:bg-muted",
                picked === i && "bg-primary/10",
                FOCUS,
              )}
            >
              <span className="flex min-w-0 items-center gap-1.5 font-mono text-xs">
                <span className="shrink-0 text-muted-foreground/70 tabular">{pad(i, n)}</span>
                <span
                  className={cn("truncate", !mm.presentAtEnd && "italic text-muted-foreground")}
                >
                  {mm.name}
                </span>
                {!mm.presentAtEnd && (
                  <span className="shrink-0 text-[10px] text-muted-foreground">before only</span>
                )}
              </span>
              {mm.description && (
                <span className="flex min-w-0 items-center gap-1.5 pl-7 text-[11px] text-muted-foreground">
                  <Source source={mm.description.source} />
                  <span className="truncate">{mm.description.text}</span>
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function ModuleCard({
  repo,
  m,
  n,
  onClose,
}: {
  repo: RepoBundle;
  m: ModuleInfo;
  n: number;
  onClose: () => void;
}) {
  const rows: [string, number | null, number][] = [
    ["lines", m.loc, 0],
    ["files", m.files, 0],
    ["instability", m.instability, 2],
    ["used by", m.linksIn, 0],
    ["uses", m.linksOut, 0],
    ["changes 12m", m.changes12m, 0],
  ];
  const stats = rows.filter((row): row is [string, number, number] => row[1] !== null);
  return (
    <div className="flex flex-col gap-3 border-b pb-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-mono text-xs text-muted-foreground">module {pad(m.index, n)}</p>
          <h3
            className={cn(
              "font-mono text-base font-semibold break-words",
              !m.presentAtEnd && "italic",
            )}
          >
            {m.name}
          </h3>
          <p className="font-mono text-[10px] break-all text-muted-foreground">{m.path}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className={cn(
            "rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground",
            FOCUS,
          )}
          aria-label="Clear the picked module"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
      {!m.presentAtEnd && (
        <p className="text-xs text-muted-foreground italic">
          This module exists only at the before date ({repo.beforeDate}). It has no numbers at the
          end snapshot.
        </p>
      )}
      {m.description && (
        <div className="flex flex-col gap-1.5">
          <Prose text={m.description.text} className="text-sm" />
          <span className="self-start">
            <Source source={m.description.source} />
          </span>
        </div>
      )}
      {stats.length > 0 && (
        <>
          <dl className="grid grid-cols-3 gap-px overflow-hidden rounded-md border bg-border font-mono text-xs">
            {stats.map(([k, v, digits]) => (
              <div key={k} className="flex flex-col gap-0.5 bg-card p-2">
                <dt className="text-[10px] text-muted-foreground">{k}</dt>
                <dd className="font-semibold tabular">{digits ? v.toFixed(digits) : fmt(v)}</dd>
              </div>
            ))}
          </dl>
          <p className="text-[11px] text-muted-foreground">
            &ldquo;Used by&rdquo; and &ldquo;uses&rdquo; count link lines at {repo.snapshotDate}.{" "}
            <ComputedMark />
          </p>
        </>
      )}
    </div>
  );
}
