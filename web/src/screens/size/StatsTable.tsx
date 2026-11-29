// The size numbers per module, sortable by any column.
import { Link } from "react-router";
import { formatSponsorDate } from "../../components/Shell";
import type { NodeStats } from "../../contracts/generated";
import { viewLink } from "../../data/view";
import { type SortKey, sortStats } from "./tree";

/** The columns after the module name; the last one is headed with the bundle's sponsor date. */
const columns = (sponsor: string | null): { key: SortKey; label: string }[] => [
  { key: "files", label: "Files" },
  { key: "loc", label: "Lines" },
  { key: "links_in", label: "Links in" },
  { key: "links_out", label: "Links out" },
  { key: "changes_12m", label: "Changes, 12 months" },
  { key: "exceptions", label: "Exceptions" },
  { key: "share_after_2025_03", label: `After ${formatSponsorDate(sponsor)}` },
];

interface Props {
  rows: NodeStats[];
  labels: Record<string, string>;
  repoId: string;
  /** The sponsor date from the bundle (ISO), or null when it has none. */
  sponsor: string | null;
  sort: { key: SortKey; descending: boolean };
  onSort: (sort: { key: SortKey; descending: boolean }) => void;
  selected?: string;
  onSelect: (id: string) => void;
}

export function StatsTable({
  rows,
  labels,
  repoId,
  sponsor,
  sort,
  onSort,
  selected,
  onSelect,
}: Props) {
  const sorted = sortStats(rows, sort.key, sort.descending);
  return (
    <div className="table-scroll">
      <table className="stats-table">
        <thead>
          <tr>
            <th scope="col">Module</th>
            {columns(sponsor).map((column) => {
              const active = sort.key === column.key;
              return (
                <th
                  key={column.key}
                  scope="col"
                  className="num"
                  aria-sort={active ? (sort.descending ? "descending" : "ascending") : "none"}
                >
                  <button
                    type="button"
                    className={`stats-table__sort${active ? " is-active" : ""}`}
                    onClick={() =>
                      // A new column starts with the largest first; the same column flips.
                      onSort({ key: column.key, descending: active ? !sort.descending : true })
                    }
                  >
                    {column.label}
                    <svg
                      className={`stats-table__arrow${active ? (sort.descending ? " is-down" : " is-up") : ""}`}
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <path d="m18 15-6-6-6 6" />
                    </svg>
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => (
            <tr
              key={row.node_id}
              data-module={row.node_id}
              className={row.node_id === selected ? "is-selected" : undefined}
              onClick={() => onSelect(row.node_id)}
            >
              <th scope="row">
                <Link
                  className="stats-table__module"
                  to={viewLink(repoId, "grid", { cell: `${row.node_id}~${row.node_id}` })}
                  title="Show this module on the grid"
                >
                  {labels[row.node_id] ?? row.node_id}
                </Link>
              </th>
              <td className="num">{row.files.toLocaleString("en-US")}</td>
              <td className="num">{row.loc.toLocaleString("en-US")}</td>
              <td className="num">{row.links_in.toLocaleString("en-US")}</td>
              <td className="num">{row.links_out.toLocaleString("en-US")}</td>
              <td className="num">{row.changes_12m.toLocaleString("en-US")}</td>
              <td className={`num ${row.exceptions > 0 ? "exceptions--some" : "muted"}`}>
                {row.exceptions}
              </td>
              <td className="num">{Math.round(row.share_after_2025_03 * 100)}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
