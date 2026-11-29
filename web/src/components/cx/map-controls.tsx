// The parts the Map and the Overview's small grid share: the date switch, the stored
// numbers beside it, and the legend. The numbers are stored yardsticks or the stored batch
// result, never a count of the cells on screen.
import { type KeyboardEvent, useRef } from "react";
import type { MapView } from "../../cx/address";
import { fmt, pct } from "../../cx/meta";
import type { Finding, RepoBundle, Yardstick } from "../../cx/types";
import { NotMeasured } from "./badges";
import { FOCUS, cn } from "./cn";

export const GRID_ORDER_NOTE =
  "The grid uses one module order for both dates so the picture does not move. Yardstick totals use each date's own order, so they can differ from a count of the cells below the diagonal.";

export function viewLabel(repo: RepoBundle, view: MapView): string {
  if (view === "before") return `Before · ${repo.beforeDate.slice(0, 7)}`;
  if (view === "now") return "Now";
  if (!repo.batch) return "After fixes";
  const n = repo.batch.fixesApplied;
  return `After ${fmt(n)} ${n === 1 ? "fix" : "fixes"}`;
}

/** The date switch. `view` null means none is shown, for example while a fix is tried. */
export function ViewToggle({
  repo,
  view,
  onView,
  small = false,
}: {
  repo: RepoBundle;
  view: MapView | null;
  onView: (view: MapView) => void;
  small?: boolean;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const views: MapView[] = ["before", "now", "after"];
  const enabled = (v: MapView) => v !== "after" || repo.batch !== null;
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    event.preventDefault();
    const usable = views.filter(enabled);
    const at = usable.indexOf(view ?? "now");
    const next = usable[(at + step + usable.length) % usable.length]!;
    onView(next);
    refs.current[views.indexOf(next)]?.focus();
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <div
        role="radiogroup"
        aria-label="Which date the grid shows"
        onKeyDown={onKey}
        className={cn(
          "inline-flex rounded-md border bg-card p-0.5",
          small ? "text-[11px]" : "text-xs",
        )}
      >
        {views.map((v, k) => {
          const on = view === v;
          const usable = enabled(v);
          return (
            <button
              key={v}
              ref={(el) => {
                refs.current[k] = el;
              }}
              type="button"
              role="radio"
              aria-checked={on}
              aria-disabled={!usable || undefined}
              disabled={!usable}
              tabIndex={on || (view === null && v === "now") ? 0 : -1}
              title={usable ? undefined : "Not simulated in this run"}
              onClick={() => usable && onView(v)}
              className={cn(
                "rounded-[4px] px-2.5 py-1 whitespace-nowrap transition-colors",
                on
                  ? "bg-foreground text-background"
                  : usable
                    ? "text-muted-foreground hover:text-foreground"
                    : "cursor-not-allowed text-muted-foreground/50",
                FOCUS,
              )}
            >
              {viewLabel(repo, v)}
            </button>
          );
        })}
      </div>
      {!repo.batch && (
        <span className="font-mono text-[11px] text-muted-foreground">
          after fixes: not simulated in this run
        </span>
      )}
    </div>
  );
}

function Value({
  value,
  format,
  className,
}: {
  value: number | null;
  format: (v: number) => string;
  className?: string;
}) {
  return value === null ? (
    <NotMeasured />
  ) : (
    <span className={cn("font-semibold tabular", className)}>{format(value)}</span>
  );
}

const at = (y: Yardstick, view: "before" | "now") => (view === "before" ? y.before : y.now);

/**
 * The stored numbers for the view: the yardsticks at the end snapshot or at the before
 * date; for the fix batch and a tried fix, the simulation's own loop counts.
 */
export function GridNumbers({
  repo,
  view,
  fix,
  small = false,
}: {
  repo: RepoBundle;
  view: MapView;
  fix?: Finding | null;
  small?: boolean;
}) {
  const y = repo.yardsticks;
  const cls = cn("flex flex-wrap gap-x-5 gap-y-1 font-mono", small ? "text-[11px]" : "text-xs");
  if (fix?.simulation) {
    const s = fix.simulation;
    return (
      <dl className={cls}>
        <div className="flex gap-1.5">
          <dt className="text-muted-foreground">loops in this simulation</dt>
          <dd>
            {s.loopsBefore === null || s.loopsAfter === null ? (
              <NotMeasured />
            ) : (
              <span className="font-semibold tabular">
                {fmt(s.loopsBefore)} → {fmt(s.loopsAfter)}
              </span>
            )}
          </dd>
        </div>
      </dl>
    );
  }
  if (view === "after") {
    const b = repo.batch;
    return (
      <dl className={cls}>
        <div className="flex gap-1.5">
          <dt className="text-muted-foreground">loops, simulation's count</dt>
          <dd>
            {b ? (
              <span className="font-semibold tabular">
                {fmt(b.loopsBefore)} → {fmt(b.loopsAfter)}
              </span>
            ) : (
              <NotMeasured />
            )}
          </dd>
        </div>
        <div className="flex gap-1.5">
          <dt className="text-muted-foreground">against grain after fixes</dt>
          <dd>
            <NotMeasured />
          </dd>
        </div>
      </dl>
    );
  }
  const share = at(y.againstGrainShare, view);
  const links = at(y.againstGrain, view);
  const pairs = at(y.twoWayPairs, view);
  return (
    <dl
      className={cls}
      aria-label={
        view === "before"
          ? `Stored values at ${repo.beforeDate}`
          : `Stored values at ${repo.snapshotDate}`
      }
    >
      <div className="flex gap-1.5">
        <dt className="text-muted-foreground">against grain</dt>
        <dd className="flex gap-1.5">
          <Value value={share} format={(v) => pct(v)} className="text-accent" />
          {!small && links !== null && (
            <span className="text-muted-foreground tabular">· {fmt(links)} links</span>
          )}
        </dd>
      </div>
      <div className="flex gap-1.5">
        <dt className="text-muted-foreground">two-way pairs</dt>
        <dd>
          <Value value={pairs} format={fmt} />
        </dd>
      </div>
    </dl>
  );
}

/** The legend; always shown with the grid (spec.md §10.3). */
export function MapLegend({
  changed = false,
  emphasis = false,
  beforeOnly = false,
  small = false,
}: {
  changed?: boolean;
  emphasis?: boolean;
  beforeOnly?: boolean;
  small?: boolean;
}) {
  return (
    <ul
      aria-label="Legend"
      className={cn(
        "flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground",
        small ? "text-[11px]" : "text-xs",
      )}
    >
      <li className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-[2px] bg-grain" aria-hidden /> with the grain
      </li>
      <li className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-[2px] bg-against" aria-hidden /> against the grain
      </li>
      <li className="flex items-center gap-1.5">
        <span className="flex gap-px" aria-hidden>
          <span className="size-2.5 rounded-[2px] bg-grain/20" />
          <span className="size-2.5 rounded-[2px] bg-grain" />
        </span>
        deeper = more links
      </li>
      <li className="flex items-center gap-1.5">
        <span className="size-2.5 rounded-[2px] border-[1.5px] border-foreground" aria-hidden /> in
        a top-10 finding
      </li>
      {emphasis && (
        <li className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-[2px] border-2 border-foreground bg-card" aria-hidden />{" "}
          in this finding
        </li>
      )}
      {changed && (
        <li className="flex items-center gap-1.5">
          <span
            className="size-2.5 rounded-[2px] border border-dashed border-foreground"
            aria-hidden
          />{" "}
          changed by the simulation
        </li>
      )}
      {beforeOnly && (
        <li className="flex items-center gap-1.5">
          <span className="font-mono italic" aria-hidden>
            name
          </span>{" "}
          only at the before date
        </li>
      )}
    </ul>
  );
}
