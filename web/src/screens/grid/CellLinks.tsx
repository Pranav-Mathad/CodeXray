import { Link } from "react-router";
import { Badge } from "../../components/Badge";
import type { Edge, NodeDescription } from "../../contracts/generated";
import { viewLink } from "../../data/view";
import { againstGrain } from "./cells";

interface Props {
  repoId: string;
  order: string[];
  src: string;
  dst: string;
  edge: Edge | undefined;
  reverse: Edge | undefined;
  labels: Record<string, string>;
  descriptions: Map<string, NodeDescription>;
  finding: string | undefined;
}

/** The lines behind one cell, each one click from the code (spec.md §10.3). */
export function CellLinks({
  repoId,
  order,
  src,
  dst,
  edge,
  reverse,
  labels,
  descriptions,
  finding,
}: Props) {
  const name = (id: string) => labels[id] ?? id;

  if (src === dst) {
    return (
      <section className="cell-panel" aria-label="Selected module">
        <h2 className="cell-panel__title">{name(src)}</h2>
        <ModuleText description={descriptions.get(src)} />
      </section>
    );
  }

  const count = edge?.count ?? 0;
  const back = reverse?.count ?? 0;
  const grain = count > 0 && againstGrain(order, src, dst);
  const refs = (edge?.refs ?? []).filter((ref) => ref.kind === "lines" && ref.path);

  return (
    <section className="cell-panel" aria-label="Selected cell">
      <h2 className="cell-panel__title">
        {name(src)} <span className="muted">uses</span> {name(dst)}
      </h2>
      <p className="cell-panel__count">
        <b className={grain ? "exceptions--some" : undefined}>
          {count === 0 ? "No links" : `${count} ${count === 1 ? "link" : "links"}`}
        </b>
        {count > 0 && <span className="tag">{grain ? "Against the grain" : "With the grain"}</span>}
      </p>
      <p className="muted small">
        The other way round, {name(dst)} uses {name(src)}{" "}
        {back === 0 ? "not at all." : `${back} ${back === 1 ? "time" : "times"}.`}
      </p>

      {count > 0 && (
        <>
          <h3 className="cell-panel__head">Lines behind this cell</h3>
          {refs.length > 0 ? (
            <ul className="cell-links">
              {refs.map((ref) => (
                <li key={ref.id}>
                  <Link
                    className="cell-links__row"
                    to={viewLink(repoId, "code", {
                      finding,
                      at: `${ref.blob_sha}:${ref.start_line}-${ref.end_line}`,
                    })}
                  >
                    <span className="mono cell-links__loc">
                      {ref.path}:
                      {ref.start_line === ref.end_line
                        ? ref.start_line
                        : `${ref.start_line}-${ref.end_line}`}
                    </span>
                    <span className="muted small">{ref.role}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted small">No line references were stored for this cell.</p>
          )}
          {refs.length > 0 && refs.length < count && (
            <p className="muted small cell-panel__more">
              {refs.length} of {count} shown. Every link stores the rule that made it and the line
              that proves it.
            </p>
          )}
        </>
      )}

      <div className="cell-panel__modules">
        {[src, dst].map((id) => (
          <div key={id}>
            <h3 className="cell-panel__head">{name(id)}</h3>
            <ModuleText description={descriptions.get(id)} />
          </div>
        ))}
      </div>
    </section>
  );
}

export function ModuleText({ description }: { description: NodeDescription | undefined }) {
  if (!description) return <p className="muted small">No description for this module.</p>;
  return (
    <p className="small">
      <Badge origin={description.source === "ai" ? "ai" : "computed"} />
      <Ticks text={description.text} />
    </p>
  );
}

/** Text with `backtick` spans shown as code, the way the descriptions name modules. */
export function Ticks({ text }: { text: string }) {
  return (
    <>
      {text.split("`").map((part, i) =>
        i % 2 === 1 ? (
          <code key={i} className="mono">
            {part}
          </code>
        ) : (
          part
        ),
      )}
    </>
  );
}
