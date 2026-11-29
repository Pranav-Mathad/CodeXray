import { ArrowRight } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { type MapView, mapPath } from "../../cx/address";
import type { RepoBundle } from "../../cx/types";
import { FOCUS, cn } from "./cn";
import { GridNumbers, MapLegend, ViewToggle, viewLabel } from "./map-controls";
import { gridMax, pictureFor, topFindingCells } from "./map-model";
import { Matrix } from "./matrix";
import { SectionHead } from "./primitives";

/** The small grid on the Overview; a cell opens the Map with that cell selected. */
export function OverviewMap({ repo }: { repo: RepoBundle }) {
  const [view, setView] = useState<MapView>("now");
  const navigate = useNavigate();
  const ids = useMemo(() => repo.modules.map((m) => m.id), [repo]);
  const picture = useMemo(() => pictureFor(repo, { kind: view }), [repo, view]);
  const flagged = useMemo(() => new Set(topFindingCells(repo).keys()), [repo]);
  return (
    <div className="flex flex-col gap-4">
      <SectionHead
        eyebrow="Map"
        title="Which module uses which"
        aside={
          <Link
            to={mapPath(repo.id, { view })}
            className={cn(
              "inline-flex items-center gap-1 rounded-sm text-foreground hover:underline",
              FOCUS,
            )}
          >
            Open map <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        }
      />
      <div className="flex flex-col gap-2">
        <ViewToggle repo={repo} view={view} onView={setView} small />
        <GridNumbers repo={repo} view={view} small />
      </div>
      <div className="rounded-lg border bg-card p-3">
        <Matrix
          compact
          modules={repo.modules}
          values={picture.values}
          max={gridMax(repo)}
          flagged={flagged}
          changed={picture.changed}
          changeSource="in the batch simulation"
          selected={null}
          onSelect={(cell) => {
            if (!cell) return;
            navigate(
              mapPath(repo.id, {
                view,
                cell: cell[0] === cell[1] ? null : [ids[cell[0]]!, ids[cell[1]]!],
              }),
            );
          }}
          label={`Small module grid, ${viewLabel(repo, view)}. Enter opens the Map at the cell`}
        />
      </div>
      {view === "after" && repo.batch && !repo.matrixFixed && (
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Not recoloured: the simulation counted links on a different basis from the grid. Its
          changed cells are outlined; the Map lists them.
        </p>
      )}
      <div className="flex flex-col gap-2">
        <p className="font-mono text-[11px] text-muted-foreground">
          Hover or focus a cell. Rows use columns. Click to open it on the Map.
        </p>
        <MapLegend small changed={picture.changes.length > 0} />
      </div>
    </div>
  );
}
