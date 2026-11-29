// Screen 5, before and after (spec.md §10.2, §12): the same grid at two dates, what
// changed and whether it was planned, and each decision tracked across every snapshot.
import "./beforeafter/beforeafter.css";
import { useMemo } from "react";
import { formatDate } from "../components/Shell";
import { type Bundle, sponsorDate } from "../data/bundle";
import { useSetView, useView } from "../data/view";
import { Changes } from "./beforeafter/Changes";
import {
  type Side,
  cellsAt,
  changedCells,
  changedFrom,
  yardstickLabel,
  yardstickValue,
} from "./beforeafter/compare";
import { DecisionSeries, SeriesKey, YardstickSeriesList } from "./beforeafter/DecisionSeries";
import { Switch } from "./beforeafter/Switch";
import { MatrixCanvas } from "./grid/MatrixCanvas";

export function BeforeAfter({ bundle }: { bundle: Bundle }) {
  const view = useView();
  const setView = useSetView();
  const file = bundle.beforeAfter;
  const side: Side = view.snapshot === file.before.date ? "before" : "after";
  const date = side === "before" ? file.before.date : file.after.date;
  const sponsor = sponsorDate(bundle.index);

  const labels = useMemo(() => {
    const out: Record<string, string> = {};
    for (const node of bundle.map.nodes) if (node.level === "module") out[node.id] = node.path;
    // A module that existed only at the earlier date has no node in today's map.
    for (const id of file.module_order) out[id] ??= id.replace(/^M:/, "");
    return out;
  }, [bundle.map.nodes, file.module_order]);

  const changes = useMemo(() => changedCells(file), [file]);
  const cells = useMemo(() => cellsAt(file, side), [file, side]);
  const changed = useMemo(() => changedFrom(changes, side), [changes, side]);
  const order = useMemo(
    () => new Map(bundle.index.snapshots.map((s, i) => [s.sha, i])),
    [bundle.index.snapshots],
  );
  const figures = file.yardsticks.flatMap((y) => {
    const point = y.series.find((p) => p.snapshot_date === date);
    return point ? [{ name: y.name, value: point.value }] : [];
  });
  const linksAdded = file.cells.filter((c) => c.before === 0 && c.after > 0).length;
  const linksRemoved = file.cells.filter((c) => c.before > 0 && c.after === 0).length;

  return (
    <div className="ba-screen">
      <header className="ba-head">
        <div>
          <h1 className="screen-title">Before and after</h1>
          <p className="muted ba-head__lede">
            The structure at {formatDate(file.before.date)} and {formatDate(file.after.date)}, on
            one layout. This panel describes what changed. Three repositories with no comparison
            group cannot show cause, so it does not say why.
          </p>
        </div>
        <Switch
          before={file.before}
          after={file.after}
          side={side}
          onChange={(next) =>
            setView({ snapshot: next === "before" ? file.before.date : file.after.date })
          }
        />
      </header>

      <dl className="ba-figures">
        {figures.map((f) => (
          <div key={f.name}>
            <dt>{yardstickLabel(f.name)}</dt>
            <dd>{yardstickValue(f.name, f.value)}</dd>
          </div>
        ))}
        <div>
          <dt>Module links added since {formatDate(file.before.date)}</dt>
          <dd>{linksAdded}</dd>
        </div>
        <div>
          <dt>Module links removed</dt>
          <dd>{linksRemoved}</dd>
        </div>
      </dl>

      <div className="ba-body">
        <section className="ba-body__grid" aria-label={`Structure grid at ${formatDate(date)}`}>
          <MatrixCanvas order={file.module_order} cells={cells} labels={labels} changed={changed} />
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
              <i className="ba-swatch ba-swatch--corner" aria-hidden="true" />
              Count differs between the dates
            </span>
            <span className="grid-legend__item">
              <i className="ba-swatch ba-swatch--absent" aria-hidden="true" />
              Absent here, present at the other date
            </span>
          </div>
        </section>

        <section className="ba-body__changes" aria-labelledby="changes-title">
          <h2 id="changes-title" className="panel-head ba-first-head">
            What changed, and was it planned
          </h2>
          <Changes changes={file.changes} repoId={bundle.index.repo_id} />
          <p className="footnote">
            A change with no restructuring commit, decision document or stated goal behind it is
            labelled "no stated intent". It is never called anything worse by default.
          </p>
        </section>
      </div>

      <section className="ba-series" aria-labelledby="series-title">
        <h2 id="series-title" className="section-title">
          Each decision over time
        </h2>
        <SeriesKey sponsor={sponsor} adoption={file.adoption_date} />
        <DecisionSeries
          decisions={bundle.decisions.decisions}
          checks={bundle.decisions.checks}
          order={order}
          sponsor={sponsor}
          adoption={file.adoption_date}
        />
        <h2 className="section-title ba-series__second">The project yardsticks</h2>
        <YardstickSeriesList
          yardsticks={file.yardsticks}
          sponsor={sponsor}
          adoption={file.adoption_date}
        />
      </section>
    </div>
  );
}
