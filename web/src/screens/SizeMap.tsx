// Screen 6, size map and table (spec.md §10.2): where the code mass is, where code changed
// after March 2025 landed, and the numbers behind both.
import "./size/size.css";
import { useMemo, useState } from "react";
import { type Bundle, sponsorDate } from "../data/bundle";
import { StatsTable } from "./size/StatsTable";
import { Treemap, TreemapLegend } from "./size/Treemap";
import { type SortKey, buildTree } from "./size/tree";

export function SizeMap({ bundle }: { bundle: Bundle }) {
  const { map, index } = bundle;
  const sponsor = sponsorDate(index);
  const tree = useMemo(() => buildTree(map.nodes), [map.nodes]);
  const stats = useMemo(() => new Map(map.stats.map((s) => [s.node_id, s])), [map.stats]);
  const moduleIds = useMemo(
    () => new Set(map.nodes.filter((n) => n.level === "module").map((n) => n.id)),
    [map.nodes],
  );
  const labels = useMemo(() => {
    const out: Record<string, string> = {};
    for (const node of map.nodes) out[node.id] = node.path;
    return out;
  }, [map.nodes]);
  const rows = map.stats.filter((s) => moduleIds.has(s.node_id));
  const [sort, setSort] = useState<{ key: SortKey; descending: boolean }>({
    key: "loc",
    descending: true,
  });
  const [selected, setSelected] = useState<string | undefined>();

  const focusRow = (id: string) => {
    setSelected(id);
    requestAnimationFrame(() =>
      [...document.querySelectorAll<HTMLElement>("[data-module]")]
        .find((row) => row.dataset.module === id)
        ?.scrollIntoView?.({ behavior: "smooth", block: "center" }),
    );
  };

  return (
    <div className="size-screen">
      <h1 className="screen-title">Size</h1>
      <p className="muted size-lede">
        {rows.length} modules, {tree.value.toLocaleString("en-US")} lines of code. Each rectangle is
        a file, grouped by module. Click a module to find it in the table.
      </p>

      {rows.length === 0 ? (
        <div className="empty">
          <h3>Not measured in this run</h3>
          <p>The bundle has no size numbers.</p>
        </div>
      ) : (
        <>
          <Treemap
            tree={tree}
            stats={stats}
            selected={selected}
            onModule={focusRow}
            sponsor={sponsor}
          />
          <TreemapLegend sponsor={sponsor} />
          <h2 className="section-title size-table-title">Numbers per module</h2>
          <StatsTable
            rows={rows}
            labels={labels}
            repoId={index.repo_id}
            sponsor={sponsor}
            sort={sort}
            onSort={setSort}
            selected={selected}
            onSelect={setSelected}
          />
          <p className="footnote">
            Changes are non-bot changes in the 12 months before the snapshot. No figure here ranks a
            person.
          </p>
        </>
      )}
    </div>
  );
}
