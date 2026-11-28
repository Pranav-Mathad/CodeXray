// Screen 2, the structure grid (spec.md §10.2): modules by modules, ordered so normal
// dependencies fall above the diagonal; anything below it points against the grain.
import "./grid/grid.css";
import { useMemo } from "react";
import { Link } from "react-router";
import type { Bundle } from "../data/bundle";
import { useSetView, useView, viewLink } from "../data/view";
import {
  againstGrain,
  cellKey,
  findingCells,
  findingModules,
  moduleEdges,
  splitCellKey,
} from "./grid/cells";
import { applyChanges, changeMap } from "./grid/applyFix";
import { CellLinks, ModuleText } from "./grid/CellLinks";
import { FixPanel } from "./grid/FixPanel";
import { MatrixCanvas } from "./grid/MatrixCanvas";

export function Grid({ bundle }: { bundle: Bundle }) {
  const view = useView();
  const setView = useSetView();
  const { map, index } = bundle;
  const order = map.module_order;

  const edges = useMemo(() => moduleEdges(order, map.edges), [order, map.edges]);
  const byKey = useMemo(() => new Map(edges.map((e) => [cellKey(e.src, e.dst), e])), [edges]);
  const labels = useMemo(() => {
    const out: Record<string, string> = {};
    for (const node of map.nodes) if (node.level === "module") out[node.id] = node.path;
    return out;
  }, [map.nodes]);
  const descriptions = useMemo(
    () => new Map(map.descriptions.map((d) => [d.node_id, d])),
    [map.descriptions],
  );
  const cells = useMemo(
    () => edges.map((e) => ({ src: e.src, dst: e.dst, count: e.count })),
    [edges],
  );

  const finding = bundle.findings.findings.find((f) => f.id === view.finding);
  const highlight = useMemo(
    () => (finding ? findingCells(finding, map.nodes, edges) : undefined),
    [finding, map.nodes, edges],
  );
  const emphasis = useMemo(
    () => (finding ? findingModules(finding, map.nodes) : undefined),
    [finding, map.nodes],
  );

  // A simulated fix from the address: the open finding's ("one") or the batch ("all").
  const batch = bundle.report.batch_simulation;
  const changes = useMemo(() => {
    if (view.fix === "one" && finding?.simulation?.simulated)
      return finding.simulation.cell_changes;
    if (view.fix === "all" && batch) return batch.cell_changes;
    return [];
  }, [view.fix, finding, batch]);
  const shown = useMemo(() => applyChanges(cells, changes), [cells, changes]);
  const changed = useMemo(() => (changes.length > 0 ? changeMap(changes) : undefined), [changes]);

  const selected = view.cell ? splitCellKey(view.cell) : null;
  const validSelection = selected && labels[selected[0]] && labels[selected[1]] ? selected : null;

  const against = shown
    .filter((c) => againstGrain(order, c.src, c.dst))
    .sort(
      (a, b) => b.count - a.count || cellKey(a.src, a.dst).localeCompare(cellKey(b.src, b.dst)),
    );
  const name = (id: string) => labels[id] ?? id;
  const repoId = index.repo_id;

  return (
    <div className="grid-screen">
      <header className="grid-screen__head">
        <div>
          <h1 className="screen-title">Structure grid</h1>
          <p className="muted grid-screen__lede">
            {order.length} modules. A row uses the modules in its columns. Users sit at the top,
            foundations at the bottom, so a normal dependency falls above the diagonal and anything
            below it points against the grain.
          </p>
        </div>
      </header>

      {finding && (
        <div className="finding-strip" role="status">
          <span className="finding-strip__rank">Finding {finding.priority.rank}</span>
          <span className="finding-strip__title">{finding.title}</span>
          {highlight && highlight.size === 0 && (
            <span className="muted small">It sits inside one module, so no cell is outlined.</span>
          )}
          <span className="finding-strip__links">
            <Link className="text-link" to={viewLink(repoId, "decisions", { finding: finding.id })}>
              Back to the finding
            </Link>
            <button
              type="button"
              className="text-link"
              onClick={() => setView({ finding: undefined })}
            >
              Clear
            </button>
          </span>
        </div>
      )}

      <FixPanel finding={finding} batch={batch} fix={view.fix} setFix={(fix) => setView({ fix })} />

      <div className="grid-screen__body">
        <div className="grid-screen__matrix">
          <MatrixCanvas
            order={order}
            cells={shown}
            changed={changed}
            labels={labels}
            highlight={highlight}
            emphasis={emphasis}
            selected={validSelection ? cellKey(validSelection[0], validSelection[1]) : undefined}
            onSelect={(key) => setView({ cell: key })}
            labelTip={(id) => <ModuleText description={descriptions.get(id)} />}
          />
          <Legend />
        </div>

        <aside className="grid-screen__side" aria-label="Details">
          {validSelection && changed?.has(cellKey(validSelection[0], validSelection[1])) && (
            <p className="sim-note small">
              In the simulated fix this cell goes from{" "}
              {changed.get(cellKey(validSelection[0], validSelection[1]))!.before} to{" "}
              {changed.get(cellKey(validSelection[0], validSelection[1]))!.after} links.
            </p>
          )}
          {validSelection ? (
            <CellLinks
              repoId={repoId}
              order={order}
              src={validSelection[0]}
              dst={validSelection[1]}
              edge={byKey.get(cellKey(validSelection[0], validSelection[1]))}
              reverse={byKey.get(cellKey(validSelection[1], validSelection[0]))}
              labels={labels}
              descriptions={descriptions}
              finding={view.finding}
            />
          ) : (
            <p className="cell-hint muted">
              Select a cell to list the lines behind it, or a module name to read what it is for.
            </p>
          )}

          <section className="grain-list" aria-labelledby="grain-title">
            <h2 id="grain-title" className="cell-panel__head">
              Against the grain <span className="muted">{against.length}</span>
            </h2>
            {against.length === 0 ? (
              <p className="muted small">Every link between modules points with the grain.</p>
            ) : (
              <ul>
                {against.map((edge) => {
                  const key = cellKey(edge.src, edge.dst);
                  const on = view.cell === key;
                  return (
                    <li key={key}>
                      <button
                        type="button"
                        className={`grain-list__row${on ? " is-on" : ""}${highlight?.has(key) ? " is-finding" : ""}`}
                        aria-pressed={on}
                        onClick={() => setView({ cell: key })}
                      >
                        <span>
                          {name(edge.src)} <span className="muted">uses</span> {name(edge.dst)}
                        </span>
                        <b className="exceptions--some">{edge.count}</b>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

function Legend() {
  return (
    <div className="grid-legend">
      <span className="grid-legend__item">
        <span className="grid-legend__ramp" aria-hidden="true" />
        Links, few to many
      </span>
      <span className="grid-legend__item">
        <i className="grid-legend__swatch grid-legend__swatch--against" aria-hidden="true" />
        Against the grain
      </span>
      <span className="grid-legend__item">
        <i className="grid-legend__swatch grid-legend__swatch--finding" aria-hidden="true" />
        Cells of the open finding
      </span>
      <span className="grid-legend__item">
        <i className="grid-legend__swatch grid-legend__swatch--empty" aria-hidden="true" />
        No links
      </span>
    </div>
  );
}
