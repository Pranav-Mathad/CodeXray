// Screen 3, the close-up (spec.md §10.2): only the modules of one finding and the links
// between them, at positions computed when the bundle was built.
import "./closeup/closeup.css";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import type { Bundle } from "../data/bundle";
import { useSetView, useView, viewLink } from "../data/view";
import { type GraphEdge, type GraphNode, Graph } from "./closeup/Graph";
import { closeUpEdges, closeUpModules } from "./closeup/select";
import { ModuleText } from "./grid/CellLinks";
import { againstGrain, cellKey, findingModules, splitCellKey } from "./grid/cells";

export function CloseUp({ bundle }: { bundle: Bundle }) {
  const view = useView();
  const setView = useSetView();
  const { map, index } = bundle;
  const repoId = index.repo_id;
  const order = map.module_order;
  const finding = bundle.findings.findings.find((f) => f.id === view.finding);
  const [selectedNode, setSelectedNode] = useState<string | undefined>();

  const labels = useMemo(() => {
    const out: Record<string, string> = {};
    for (const node of map.nodes) if (node.level === "module") out[node.id] = node.path;
    return out;
  }, [map.nodes]);
  const descriptions = useMemo(
    () => new Map(map.descriptions.map((d) => [d.node_id, d])),
    [map.descriptions],
  );

  const graph = useMemo(() => {
    if (!finding) return null;
    const layout = bundle.layouts.layouts.find((l) => l.finding_id === finding.id);
    const modules = layout?.positions.length
      ? layout.positions.map((p) => p.node_id)
      : closeUpModules(finding, map.nodes, map.edges, order);
    const at = new Map(layout?.positions.map((p) => [p.node_id, p]) ?? []);
    const primary = findingModules(finding, map.nodes);
    const nodes: GraphNode[] = modules.map((id, i) => ({
      id,
      label: labels[id] ?? id.replace(/^M:/, ""),
      // A module the build did not place falls back to a fixed row, never a random spot.
      x: at.get(id)?.x ?? i * 200,
      y: at.get(id)?.y ?? 0,
      primary: primary.has(id),
    }));
    const edges: GraphEdge[] = closeUpEdges(modules, order, map.edges)
      .map((e) => ({
        id: cellKey(e.src, e.dst),
        src: e.src,
        dst: e.dst,
        count: e.count,
        against: againstGrain(order, e.src, e.dst),
      }))
      .sort(
        (a, b) =>
          Number(b.against) - Number(a.against) || b.count - a.count || a.id.localeCompare(b.id),
      );
    return { nodes, edges, placed: Boolean(layout) };
  }, [finding, bundle.layouts, map.nodes, map.edges, order, labels]);

  if (!finding || !graph) {
    const top = bundle.findings.findings.slice(0, 10);
    return (
      <div className="closeup-screen">
        <h1 className="screen-title">Close-up</h1>
        <p className="muted closeup-lede">
          {view.finding
            ? "That finding is not in this repository's report. Choose one below."
            : "A close-up draws only the modules of one finding and the links between them. Choose a finding."}
        </p>
        <ol className="closeup-pick">
          {top.map((f) => (
            <li key={f.id}>
              <Link
                className="closeup-pick__row"
                to={viewLink(repoId, "close-up", { finding: f.id, ai: view.ai })}
              >
                <span className="closeup-pick__rank">{f.priority.rank}</span>
                <span>{f.title}</span>
              </Link>
            </li>
          ))}
        </ol>
      </div>
    );
  }

  const cell = view.cell ? splitCellKey(view.cell) : null;
  const edge = cell ? graph.edges.find((e) => e.src === cell[0] && e.dst === cell[1]) : undefined;
  const name = (id: string) => labels[id] ?? id;

  return (
    <div className="closeup-screen">
      <h1 className="screen-title">Close-up</h1>
      <div className="finding-strip" role="status">
        <span className="finding-strip__rank">Finding {finding.priority.rank}</span>
        <span className="finding-strip__title">{finding.title}</span>
        <span className="finding-strip__links">
          <Link
            className="text-link"
            to={viewLink(repoId, "decisions", { finding: finding.id, ai: view.ai })}
          >
            Back to the finding
          </Link>
          <Link
            className="text-link"
            to={viewLink(repoId, "grid", { finding: finding.id, ai: view.ai })}
          >
            Show on grid
          </Link>
        </span>
      </div>

      <div className="closeup-body">
        <div className="closeup-body__graph">
          <Graph
            nodes={graph.nodes}
            edges={graph.edges}
            selectedEdge={edge?.id}
            selectedNode={selectedNode}
            onEdge={(e) => {
              setSelectedNode(undefined);
              setView({ cell: e.id });
            }}
            onNode={(id) => setSelectedNode(id)}
          />
          <p className="footnote">
            Only the modules of this finding and their strongest neighbours are drawn. Modules of
            the finding have an ink border; links against the grain are vermilion. Positions were
            computed when the bundle was built, so the picture is the same on every visit.
          </p>
        </div>

        <aside className="closeup-body__side" aria-label="Details">
          {selectedNode && (
            <section className="closeup-detail">
              <h2 className="cell-panel__title">{name(selectedNode)}</h2>
              <ModuleText description={descriptions.get(selectedNode)} />
            </section>
          )}
          {!selectedNode && edge && (
            <section className="closeup-detail">
              <h2 className="cell-panel__title">
                {name(edge.src)} <span className="muted">uses</span> {name(edge.dst)}
              </h2>
              <p className="cell-panel__count">
                <b className={edge.against ? "exceptions--some" : undefined}>
                  {edge.count} {edge.count === 1 ? "link" : "links"}
                </b>
                <span className="tag">{edge.against ? "Against the grain" : "With the grain"}</span>
              </p>
              <Link
                className="button"
                to={viewLink(repoId, "grid", { finding: finding.id, cell: edge.id, ai: view.ai })}
              >
                See the lines on the grid
              </Link>
            </section>
          )}
          {!selectedNode && !edge && (
            <p className="cell-hint muted">
              Select an arrow to see its links, or a box to read what the module is for.
            </p>
          )}

          <h2 className="panel-head">Links in this close-up</h2>
          {graph.edges.length === 0 ? (
            <p className="muted small">No links between these modules.</p>
          ) : (
            <ul className="closeup-links">
              {graph.edges.map((e) => (
                <li key={e.id}>
                  <button
                    type="button"
                    className={`closeup-links__row${edge?.id === e.id ? " is-on" : ""}`}
                    aria-pressed={edge?.id === e.id}
                    onClick={() => {
                      setSelectedNode(undefined);
                      setView({ cell: e.id });
                    }}
                  >
                    <span>
                      {name(e.src)} <span className="muted">uses</span> {name(e.dst)}
                    </span>
                    <b className={e.against ? "exceptions--some" : undefined}>{e.count}</b>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
