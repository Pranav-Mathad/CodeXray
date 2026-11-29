import { ArrowDown, ArrowUp, ArrowUpDown, X } from "lucide-react";
import { useMemo } from "react";
import { useSearchParams } from "react-router";
import { ComputedMark, NotMeasured } from "../components/cx/badges";
import { FOCUS, cn } from "../components/cx/cn";
import { Eyebrow, Panel, SectionHead } from "../components/cx/primitives";
import { useTitle } from "../components/cx/use-page";
import { fmt, pct } from "../cx/meta";
import type { FileSize, RepoBundle } from "../cx/types";
import { ShareLegend, Swatch } from "./size/scale";
import {
  type Scope,
  type SizeRow,
  type SizeState,
  type SortKey,
  buildTree,
  fileShare,
  readSizeState,
  sizeParams,
  sizeRows,
  sortRows,
} from "./size/tree";
import { SizeTreemap } from "./size/treemap";
import { useRepo } from "./RepoLayout";

/** Modules listed in "where the new lines landed". */
const LANDED_SHOWN = 8;
/** Largest files listed for the selected module. */
const FILES_SHOWN = 10;

const num = (v: number | null) => (v === null ? <NotMeasured /> : fmt(v));
const share = (v: number | null) => (v === null ? <NotMeasured /> : pct(v, 0));

/** The Size screen (spec.md §10.2 screen 6): code mass, where new code landed, and the table. */
export function Size() {
  const repo = useRepo();
  useTitle(`Size · ${repo.name}`);
  const sponsor = repo.sponsorDate ?? repo.beforeDate;
  const present = useMemo(() => repo.modules.filter((m) => m.presentAtEnd), [repo.modules]);
  const ids = useMemo(() => present.map((m) => m.id), [present]);
  const [params, setParams] = useSearchParams();
  const state = readSizeState(params, ids);
  const update = (patch: Partial<SizeState>) =>
    setParams(sizeParams({ ...state, ...patch }), { replace: true });

  const tree = useMemo(
    () => buildTree(present, repo.fileSizes, state.scope),
    [present, repo.fileSizes, state.scope],
  );
  const rows = useMemo(() => sizeRows(present, repo.fileSizes), [present, repo.fileSizes]);
  const inScope =
    repo.fileSizes?.filter((f) => state.scope === "all" || f.kind === "production").length ?? null;
  const gone = repo.modules.length - present.length;
  const selected = state.module ? (rows.find((r) => r.m.id === state.module) ?? null) : null;
  const toggle = (id: string) => update({ module: id === state.module ? null : id });

  return (
    <div className="flex flex-col gap-12">
      <div className="flex max-w-3xl flex-col gap-3">
        <Eyebrow>Size</Eyebrow>
        <h2 className="text-3xl font-semibold tracking-tight text-balance">
          Where the code mass is, and where code from after {sponsor.slice(0, 7)} landed.
        </h2>
        <p className="leading-relaxed text-muted-foreground">
          {fmt(tree.children.length)} modules, {fmt(tree.value)} lines
          {inScope !== null && <> in {fmt(inScope)} files</>} at {repo.snapshotDate},{" "}
          {state.scope === "production" ? "production files only" : "every file kind"}. Each
          rectangle is a file, grouped by module. Select a module in the map or the table.
          {gone > 0 &&
            ` ${fmt(gone)} ${gone === 1 ? "module exists" : "modules exist"} only at ${repo.beforeDate} and ${gone === 1 ? "is" : "are"} left out.`}
        </p>
      </div>

      {tree.value === 0 ? (
        <Panel className="flex flex-col gap-1 p-5 text-sm">
          <NotMeasured />
          <p className="text-muted-foreground">The bundle holds no size numbers.</p>
        </Panel>
      ) : (
        <>
          <section className="flex flex-col gap-3" aria-labelledby="size-map">
            <SectionHead
              eyebrow="Size map"
              title="Lines of code by module and file"
              id="size-map"
              aside={
                repo.fileSizes === null ? (
                  <span className="inline-flex items-center gap-1.5">
                    files: <NotMeasured />
                  </span>
                ) : (
                  <ScopeSwitch scope={state.scope} onChange={(scope) => update({ scope })} />
                )
              }
            />
            <ShareLegend sponsor={sponsor} />
            <SizeTreemap tree={tree} selected={state.module} onModule={toggle} sponsor={sponsor} />
            <p className="text-xs leading-relaxed text-muted-foreground">
              Line origin is read for production files only, so test and generated files have no
              value. A line counts from the last change that touched it, which is not always the
              change that first wrote it.
            </p>
          </section>

          {selected && (
            <Selected
              repo={repo}
              row={selected}
              sponsor={sponsor}
              onClear={() => update({ module: null })}
            />
          )}

          <Landed rows={rows} sponsor={sponsor} onSelect={(id) => update({ module: id })} />

          <ModuleTable
            rows={rows}
            sponsor={sponsor}
            state={state}
            onSort={(sort, descending) => update({ sort, descending })}
            onSelect={toggle}
          />
        </>
      )}
    </div>
  );
}

function ScopeSwitch({ scope, onChange }: { scope: Scope; onChange: (s: Scope) => void }) {
  const options: [Scope, string][] = [
    ["production", "Production files"],
    ["all", "All files"],
  ];
  return (
    <div
      role="group"
      aria-label="Files shown"
      className="inline-flex rounded-md border bg-card p-0.5"
    >
      {options.map(([value, label]) => (
        <button
          key={value}
          type="button"
          aria-pressed={scope === value}
          onClick={() => onChange(value)}
          className={cn(
            "rounded-sm px-2.5 py-1 text-xs",
            scope === value
              ? "bg-ink text-ink-foreground"
              : "text-muted-foreground hover:text-foreground",
            FOCUS,
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function Selected({
  repo,
  row,
  sponsor,
  onClear,
}: {
  repo: RepoBundle;
  row: SizeRow;
  sponsor: string;
  onClear: () => void;
}) {
  const m = row.m;
  const own: FileSize[] = (repo.fileSizes ?? [])
    .filter((f) => f.module === m.id)
    .sort((a, b) => b.loc - a.loc || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .slice(0, FILES_SHOWN);
  return (
    <section aria-labelledby="selected-module">
      <Panel className="flex flex-col gap-4 p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <Eyebrow>Selected module</Eyebrow>
            <h3 id="selected-module" className="text-lg font-semibold [overflow-wrap:anywhere]">
              {m.name}
            </h3>
            <p className="font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">
              {m.path}
              {m.kind && ` · ${m.kind}`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClear}
            className={cn(
              "inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-xs hover:bg-muted",
              FOCUS,
            )}
          >
            <X className="size-3.5" aria-hidden /> Clear
          </button>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 font-mono text-xs sm:grid-cols-4 lg:grid-cols-8">
          {(
            [
              ["lines", num(m.loc)],
              ["production lines", num(row.prodLoc)],
              ["files", num(m.files)],
              ["links in", num(m.linksIn)],
              ["links out", num(m.linksOut)],
              ["changes, 12 months", num(m.changes12m)],
              [`share after ${sponsor}`, share(m.postMarchShare)],
              [
                `lines after ${sponsor}`,
                row.afterLines === null ? <NotMeasured /> : fmt(Math.round(row.afterLines)),
              ],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="flex flex-col gap-0.5">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="text-sm font-semibold tabular">{v}</dd>
            </div>
          ))}
        </dl>
        {own.length > 0 && (
          <div className="flex flex-col gap-2">
            <p className="text-xs text-muted-foreground">Largest files, every kind</p>
            <ul className="flex flex-col divide-y">
              {own.map((f) => {
                const s = fileShare(f);
                return (
                  <li
                    key={f.path}
                    className="flex items-center justify-between gap-3 py-1.5 font-mono text-xs"
                  >
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {f.path}
                      {f.kind !== "production" && (
                        <span className="ml-1.5 text-muted-foreground">{f.kind}</span>
                      )}
                    </span>
                    <span className="flex shrink-0 items-center gap-3 tabular">
                      <span>{fmt(f.loc)}</span>
                      <span className="flex w-16 items-center justify-end gap-1.5">
                        <Swatch share={s} className={s === null ? "bg-muted" : ""} />
                        {s === null ? "no value" : pct(s, 0)}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </Panel>
    </section>
  );
}

function Landed({
  rows,
  sponsor,
  onSelect,
}: {
  rows: SizeRow[];
  sponsor: string;
  onSelect: (id: string) => void;
}) {
  const shown = sortRows(rows, "afterLines", true)
    .filter((r) => (r.afterLines ?? 0) > 0)
    .slice(0, LANDED_SHOWN);
  const total = rows.reduce((s, r) => s + (r.afterLines ?? 0), 0);
  const max = Math.max(...shown.map((r) => r.afterLines ?? 0), 1);
  const missing = rows.every((r) => r.afterLines === null);
  return (
    <section className="flex flex-col gap-4" aria-labelledby="landed">
      <SectionHead
        eyebrow={`Code from after ${sponsor}`}
        title="Where the new production lines landed"
        id="landed"
        aside={
          <span className="inline-flex items-center gap-2">
            production lines × share after the date <ComputedMark />
          </span>
        }
      />
      {missing ? (
        <NotMeasured />
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No module has lines that arrived after {sponsor} in this run.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {shown.map((r) => {
            const lines = r.afterLines ?? 0;
            return (
              <li key={r.m.id}>
                <button
                  type="button"
                  onClick={() => onSelect(r.m.id)}
                  className={cn(
                    "grid w-full grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 rounded-sm text-left text-sm hover:bg-muted sm:grid-cols-[minmax(0,16rem)_1fr_auto]",
                    FOCUS,
                  )}
                >
                  <span className="truncate font-mono text-xs" title={r.m.path}>
                    {r.m.name}
                  </span>
                  <span className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
                    <span
                      className="block h-full rounded-full bg-primary"
                      style={{ width: `${(lines / max) * 100}%` }}
                    />
                  </span>
                  <span className="font-mono text-xs whitespace-nowrap tabular">
                    {fmt(Math.round(lines))}{" "}
                    <span className="text-muted-foreground">
                      ({pct(total > 0 ? lines / total : 0, 0)})
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {!missing && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          Percentages are of all {fmt(Math.round(total))} production lines that arrived after{" "}
          {sponsor}.
        </p>
      )}
    </section>
  );
}

const COLUMNS: { key: SortKey; label: (sponsor: string) => string; numeric: boolean }[] = [
  { key: "name", label: () => "module", numeric: false },
  { key: "kind", label: () => "kind", numeric: false },
  { key: "files", label: () => "files", numeric: true },
  { key: "loc", label: () => "lines", numeric: true },
  { key: "prodLoc", label: () => "prod. lines", numeric: true },
  { key: "linksIn", label: () => "links in", numeric: true },
  { key: "linksOut", label: () => "links out", numeric: true },
  { key: "changes12m", label: () => "changes 12 mo", numeric: true },
  { key: "postMarchShare", label: (s) => `share after ${s.slice(0, 7)}`, numeric: true },
  { key: "afterLines", label: (s) => `lines after ${s.slice(0, 7)}`, numeric: true },
];

function ModuleTable({
  rows,
  sponsor,
  state,
  onSort,
  onSelect,
}: {
  rows: SizeRow[];
  sponsor: string;
  state: SizeState;
  onSort: (key: SortKey, descending: boolean) => void;
  onSelect: (id: string) => void;
}) {
  const sorted = sortRows(rows, state.sort, state.descending);
  const total = rows.reduce((s, r) => s + (r.m.loc ?? 0), 0);
  return (
    <section className="flex flex-col gap-4" aria-labelledby="size-table">
      <SectionHead
        eyebrow="Table"
        title="Numbers per module"
        id="size-table"
        aside="Sort by any column; the sort is kept in the address."
      />
      <Panel className="overflow-x-auto">
        <table className="w-full min-w-[1060px] text-sm">
          <thead>
            <tr className="border-b font-mono text-[11px] text-muted-foreground">
              {COLUMNS.map((c) => {
                const active = state.sort === c.key;
                const Icon = active ? (state.descending ? ArrowDown : ArrowUp) : ArrowUpDown;
                return (
                  <th
                    key={c.key}
                    scope="col"
                    aria-sort={active ? (state.descending ? "descending" : "ascending") : "none"}
                    className={cn("px-3 py-2 font-normal", c.numeric ? "text-right" : "text-left")}
                  >
                    <button
                      type="button"
                      onClick={() => onSort(c.key, active ? !state.descending : c.numeric)}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-sm whitespace-nowrap hover:text-foreground",
                        active && "text-foreground",
                        FOCUS,
                      )}
                    >
                      {c.label(sponsor)}
                      <Icon className={cn("size-3", !active && "opacity-40")} aria-hidden />
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="font-mono text-xs">
            {sorted.map(({ m, prodLoc, afterLines }) => {
              const isSel = m.id === state.module;
              return (
                <tr key={m.id} className={cn("border-b last:border-0", isSel && "bg-muted")}>
                  <th scope="row" className="px-3 py-2 text-left font-normal">
                    <button
                      type="button"
                      onClick={() => onSelect(m.id)}
                      aria-pressed={isSel}
                      title={m.path}
                      className={cn(
                        "max-w-[20rem] truncate rounded-sm text-left font-sans text-sm hover:underline",
                        isSel && "font-semibold",
                        FOCUS,
                      )}
                    >
                      {m.name}
                    </button>
                  </th>
                  <td className="px-3 py-2 text-muted-foreground">{m.kind ?? "–"}</td>
                  <td className="px-3 py-2 text-right tabular">{num(m.files)}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap tabular">
                    {num(m.loc)}
                    {m.loc !== null && total > 0 && (
                      <span className="ml-1.5 text-muted-foreground">{pct(m.loc / total, 1)}</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular">{num(prodLoc)}</td>
                  <td className="px-3 py-2 text-right tabular">{num(m.linksIn)}</td>
                  <td className="px-3 py-2 text-right tabular">{num(m.linksOut)}</td>
                  <td className="px-3 py-2 text-right tabular">{num(m.changes12m)}</td>
                  <td className="px-3 py-2 text-right tabular">
                    <span className="inline-flex items-center gap-1.5">
                      <Swatch
                        share={m.postMarchShare}
                        className={m.postMarchShare === null ? "bg-muted" : ""}
                      />
                      {share(m.postMarchShare)}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right tabular">
                    {afterLines === null ? <NotMeasured /> : fmt(Math.round(afterLines))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Panel>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Lines and files count every file kind; the share after the date is over production lines,
        and lines after the date are production lines × that share{" "}
        <ComputedMark className="align-middle" />. Changes are the module&apos;s changes in the 12
        months before the snapshot. No figure here ranks a person.
      </p>
    </section>
  );
}
