import { ArrowRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { FOCUS, cn } from "../components/cx/cn";
import {
  GRID_ORDER_NOTE,
  GridNumbers,
  MapLegend,
  ViewToggle,
  viewLabel,
} from "../components/cx/map-controls";
import {
  cellIndex,
  findingBySlug,
  gridMax,
  moduleIndex,
  pictureFor,
  topFindingCells,
} from "../components/cx/map-model";
import { type Cell, Matrix } from "../components/cx/matrix";
import { Eyebrow } from "../components/cx/primitives";
import { useTitle } from "../components/cx/use-page";
import {
  type MapState,
  type MapView,
  readMapState,
  repoPath,
  withMapState,
} from "../cx/address";
import { fmt } from "../cx/meta";
import { useRepo } from "./RepoLayout";
import { CellPanel } from "./map/CellPanel";
import { BatchPanel, ChangeList, FindingBanner, FixPanel } from "./map/ChangePanels";
import { ModulePanel } from "./map/ModulePanel";

/** The Map screen of one repository: the module grid (spec.md §10.2 screen 2). */
export function MapPage() {
  const repo = useRepo();
  useTitle(`Map · ${repo.name}`);
  const { search, pathname } = useLocation();
  const navigate = useNavigate();
  const ids = useMemo(() => repo.modules.map((m) => m.id), [repo]);
  const state = readMapState(search, ids);
  // The address keeps module ids readable ("?cell=M:a,M:b"), so it is written as a string.
  const update = (patch: Partial<MapState>) =>
    navigate({ pathname, search: withMapState(search, ids, patch) }, { replace: true });
  const [picked, setPicked] = useState<number | null>(null);

  const n = repo.modules.length;
  const index = moduleIndex(repo);
  // An "after" address for a run with no batch reads as Now.
  const view: MapView = state.view === "after" && !repo.batch ? "now" : state.view;
  const fixFinding = findingBySlug(repo, state.fix);
  const trying = fixFinding?.simulation?.simulated ? fixFinding : null;
  const highlighted = findingBySlug(repo, state.finding);

  const picture = useMemo(
    () => pictureFor(repo, trying ? { kind: "fix", finding: trying } : { kind: view }),
    [repo, view, trying],
  );
  const topCells = useMemo(() => topFindingCells(repo), [repo]);
  const flagged = useMemo(() => new Set(topCells.keys()), [topCells]);
  const emphasis = useMemo(() => {
    if (!highlighted) return null;
    const out = new Set<number>();
    for (const [src, dst] of highlighted.cells) {
      const i = index.get(src);
      const j = index.get(dst);
      if (i !== undefined && j !== undefined) out.add(cellIndex(n, i, j));
    }
    return out;
  }, [highlighted, index, n]);

  // Modules that exist only at the before date are listed only in the Before view.
  const listsBeforeOnly = !trying && view === "before";
  const pickedShown =
    picked !== null && (listsBeforeOnly || repo.modules[picked]?.presentAtEnd) ? picked : null;

  const selected: Cell | null = state.cell
    ? [index.get(state.cell[0])!, index.get(state.cell[1])!]
    : null;
  const select = (cell: Cell | null) => {
    if (cell && cell[0] === cell[1]) {
      setPicked(pickedShown === cell[0] ? null : cell[0]);
      update({ cell: null });
      return;
    }
    update({ cell: cell ? [ids[cell[0]]!, ids[cell[1]]!] : null });
  };

  // Escape clears the selected cell from anywhere on the page, except while typing.
  const hasCell = selected !== null;
  useEffect(() => {
    if (!hasCell) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select")) return;
      navigate({ pathname, search: withMapState(search, ids, { cell: null }) }, { replace: true });
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [hasCell, ids, search, pathname, navigate]);

  const changeSource = trying ? "in the fix's simulation" : "in the batch simulation";
  const beforeOnly = repo.modules.filter((m) => !m.presentAtEnd).length;
  const present = n - beforeOnly;
  const gridLabel = trying
    ? `Module grid with the simulated fix for finding ${trying.rank}`
    : `Module grid, ${viewLabel(repo, view)}${view === "before" ? ` (${repo.beforeDate})` : view === "now" ? ` (${repo.snapshotDate})` : ""}`;

  return (
    <div className="flex flex-col gap-8">
      <div className="flex max-w-3xl flex-col gap-3">
        <Eyebrow>
          Map · {fmt(present)} {present === 1 ? "module" : "modules"}
          {listsBeforeOnly &&
            beforeOnly > 0 &&
            ` · ${fmt(beforeOnly)} more only at the before date`}
        </Eyebrow>
        <h2 className="text-3xl font-semibold tracking-tight text-balance">
          Which module uses which
        </h2>
        <p className="leading-relaxed text-muted-foreground">
          Each row uses the columns it has links into, and cells below the diagonal point against
          the main direction of dependencies (against the grain). Click a cell to list the code
          links behind it.
        </p>
        <Link
          to={repoPath(repo.id, "size")}
          className={cn(
            "inline-flex items-center gap-1 self-start rounded-sm text-sm hover:underline",
            FOCUS,
          )}
        >
          Lines of code by module and file <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      </div>

      {highlighted && (
        <FindingBanner
          repo={repo}
          finding={highlighted}
          cellsOnGrid={emphasis?.size ?? 0}
          trying={trying?.slug === highlighted.slug}
          onTryFix={() =>
            update({ fix: trying?.slug === highlighted.slug ? null : highlighted.slug })
          }
          onClose={() => update({ finding: null })}
        />
      )}
      {state.fix && !fixFinding && (
        <p role="note" className="text-sm text-muted-foreground">
          No finding matches the fix in this address; the grid shows {viewLabel(repo, view)}.
        </p>
      )}
      {fixFinding && (
        <FixPanel
          repo={repo}
          finding={fixFinding}
          changes={picture.changes}
          onClose={() => update({ fix: null })}
        />
      )}

      <div className="flex flex-col gap-6 xl:flex-row xl:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <ViewToggle
              repo={repo}
              view={trying ? null : view}
              onView={(v) => update({ view: v, fix: null })}
            />
            <GridNumbers repo={repo} view={view} fix={trying} />
          </div>
          {!trying && view === "after" && repo.batch && (
            <BatchPanel repo={repo} batch={repo.batch} changes={picture.changes} />
          )}
          <Matrix
            modules={repo.modules}
            values={picture.values}
            max={gridMax(repo)}
            flagged={flagged}
            emphasis={emphasis}
            changed={picture.changed}
            changeSource={changeSource}
            selected={selected}
            onSelect={select}
            picked={pickedShown}
            label={gridLabel}
            footer={
              <MapLegend
                changed={picture.changes.length > 0}
                emphasis={!!emphasis && emphasis.size > 0}
                beforeOnly={beforeOnly > 0}
              />
            }
          />
          <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground">{GRID_ORDER_NOTE}</p>
          {picture.changes.length > 0 && (
            <ChangeList
              repo={repo}
              changes={picture.changes}
              onPick={(cell) => select(cell)}
              title={
                trying
                  ? "Cells the fix changes, with the simulation's own counts"
                  : "Cells the batch changes, with the simulation's own counts"
              }
            />
          )}
        </div>

        <aside className="flex w-full shrink-0 flex-col gap-4 xl:sticky xl:top-4 xl:w-[360px]">
          {selected ? (
            <CellPanel
              key={`${selected[0]}-${selected[1]}`}
              repo={repo}
              cell={selected}
              view={trying ? "fix" : view}
              values={picture.values}
              redrawn={picture.redrawn}
              change={picture.changed.get(cellIndex(n, selected[0], selected[1]))}
              changeSource={changeSource}
              finding={topCells.get(cellIndex(n, selected[0], selected[1]))}
              onClose={() => select(null)}
            />
          ) : (
            <ModulePanel
              repo={repo}
              picked={pickedShown}
              onPick={setPicked}
              beforeOnly={listsBeforeOnly}
            />
          )}
        </aside>
      </div>
    </div>
  );
}
