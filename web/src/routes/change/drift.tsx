// Architectural drift (spec.md §12.2): the project yardsticks and each decision's numbers at
// the before date and now, with their stored series. Values are read, never recounted.
import { ComputedMark, NotMeasured } from "../../components/cx/badges";
import { Panel, SectionHead, StatusPill } from "../../components/cx/primitives";
import { SeriesChart, SeriesLegend } from "../../components/cx/series-chart";
import { STATUS, fmt, pct } from "../../cx/meta";
import type { RepoBundle, SeriesPoint, Yardstick } from "../../cx/types";

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const YARDSTICKS: {
  key: keyof RepoBundle["yardsticks"];
  label: string;
  hint: string;
}[] = [
  {
    key: "againstGrainShare",
    label: "Against-the-grain share",
    hint: "Share of cross-module links that point against the main direction of dependencies.",
  },
  {
    key: "againstGrain",
    label: "Against-the-grain links",
    hint: "Cross-module links that point against the main direction.",
  },
  {
    key: "twoWayPairs",
    label: "Two-way module pairs",
    hint: "Pairs of modules that use each other.",
  },
  {
    key: "perKloc",
    label: "Exceptions per 1,000 lines",
    hint: "Decision exceptions per 1,000 lines of production code, for the decisions that apply.",
  },
  {
    key: "crossModule",
    label: "Cross-module links",
    hint: "File-to-file links that cross a module boundary.",
  },
];

/** Formats a yardstick value; both values of one yardstick share the number of decimals. */
function formatter(y: Yardstick): (v: number) => string {
  if (y.unit === "share") return (v) => pct(v);
  if (y.unit === "pairs" || y.unit === "links" || y.unit === "decisions") return (v) => fmt(v);
  const values = [y.now, y.before, ...y.series.map((p) => p.value)].filter(
    (v): v is number => v !== null,
  );
  const decimals = values.some((v) => v !== 0 && Math.abs(v) < 0.1) ? 3 : 2;
  return (v) => v.toFixed(decimals);
}

/** The first stored point on or after a date, before the last point; null when there is none. */
export function pointAfter(series: SeriesPoint[], date: string | null): SeriesPoint | null {
  if (!date || series.length < 2) return null;
  const p = series.find((s) => s.date >= date);
  return p && p !== series.at(-1) ? p : null;
}

function YardstickCard({
  repo,
  label,
  hint,
  y,
}: {
  repo: RepoBundle;
  label: string;
  hint: string;
  y: Yardstick;
}) {
  const f = formatter(y);
  const end = y.series.at(-1);
  const adoption = pointAfter(y.series, repo.adoptionDate);
  const name = label.charAt(0).toLowerCase() + label.slice(1);
  return (
    <Panel className="flex min-w-0 flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h4 className="text-sm font-medium">{label}</h4>
          <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-0.5">
          {y.now === null ? (
            <NotMeasured />
          ) : (
            <span className="font-mono text-2xl font-semibold tabular">{f(y.now)}</span>
          )}
          <span className="font-mono text-[11px] text-muted-foreground tabular">
            {y.before === null
              ? `no value at ${repo.beforeDate}`
              : `${f(y.before)} at ${repo.beforeDate}`}
          </span>
        </div>
      </div>
      <SeriesChart
        series={y.series}
        sponsorDate={repo.sponsorDate}
        adoptionDate={repo.adoptionDate}
        height={56}
        label={`${label} at each snapshot`}
      />
      <p className="text-xs leading-relaxed text-muted-foreground">
        {y.before !== null && end ? (
          <>
            From {repo.beforeDate} to {end.date}, {name} changed from{" "}
            <span className="font-mono text-foreground tabular">{f(y.before)}</span> to{" "}
            <span className="font-mono text-foreground tabular">{f(end.value)}</span>.
            {adoption && (
              <>
                {" "}
                After adoption, from the {adoption.date} snapshot to {end.date}, it changed from{" "}
                <span className="font-mono text-foreground tabular">{f(adoption.value)}</span> to{" "}
                <span className="font-mono text-foreground tabular">{f(end.value)}</span>.
              </>
            )}{" "}
          </>
        ) : (
          <>No stored value at {repo.beforeDate}, so there is no comparison. </>
        )}
        <ComputedMark className="align-middle" />
      </p>
    </Panel>
  );
}

function DecisionDrift({ repo }: { repo: RepoBundle }) {
  const list = [...repo.decisions].sort(
    (a, b) => STATUS[a.status].order - STATUS[b.status].order || byText(a.id, b.id),
  );
  if (list.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">No decision could be checked in this run.</p>
    );
  }
  const th = "px-4 py-2.5 font-normal whitespace-nowrap";
  return (
    <Panel className="overflow-x-auto">
      <table className="w-full min-w-[920px] text-sm">
        <caption className="sr-only">
          Each decision's conformance and exceptions per 1,000 lines at {repo.beforeDate} and at the
          end snapshot
        </caption>
        <thead>
          <tr className="border-b text-left font-mono text-[11px] text-muted-foreground">
            <th scope="col" className={th}>
              decision
            </th>
            <th scope="col" className={th}>
              status now
            </th>
            <th scope="col" className={`${th} text-right`}>
              conformance
              <br />
              {repo.beforeDate} → now
            </th>
            <th scope="col" className={`${th} text-right`}>
              per 1,000 lines
              <br />
              {repo.beforeDate} → now
            </th>
            <th scope="col" className={th}>
              conformance at each snapshot
            </th>
          </tr>
        </thead>
        <tbody>
          {list.map((d) => {
            const before = d.series.find((p) => p.date === repo.beforeDate) ?? null;
            const values = d.series.map((p) => p.conformance);
            return (
              <tr key={d.id} className="border-b align-middle last:border-0">
                <th scope="row" className="max-w-[26rem] px-4 py-3 text-left font-normal">
                  <span className="block text-sm leading-snug text-pretty">{d.statement}</span>
                  <span className="font-mono text-[11px] text-muted-foreground">{d.id}</span>
                </th>
                <td className="px-4 py-3">
                  <StatusPill status={d.status} />
                </td>
                <td className="px-4 py-3 text-right font-mono text-xs whitespace-nowrap tabular">
                  {before ? (
                    pct(before.conformance)
                  ) : (
                    <span className="text-muted-foreground">no check</span>
                  )}{" "}
                  → <span className="font-semibold">{pct(d.conformance)}</span>
                </td>
                <td className="px-4 py-3 text-right font-mono text-xs whitespace-nowrap tabular">
                  {before ? (
                    before.perKloc.toFixed(3)
                  ) : (
                    <span className="text-muted-foreground">no check</span>
                  )}{" "}
                  → <span className="font-semibold">{d.perKloc.toFixed(3)}</span>
                </td>
                <td className="w-[240px] px-4 py-2">
                  <SeriesChart
                    compact
                    series={d.series.map((p) => ({ date: p.date, value: p.conformance }))}
                    sponsorDate={repo.sponsorDate}
                    adoptionDate={repo.adoptionDate}
                    height={30}
                    color={STATUS[d.status].color}
                    domain={[Math.min(0.8, ...values), 1]}
                    label={`Conformance of ${d.id}`}
                    className="w-[208px]"
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Panel>
  );
}

export function Drift({ repo }: { repo: RepoBundle }) {
  return (
    <section className="flex flex-col gap-6" aria-labelledby="drift">
      <SectionHead
        eyebrow="Architectural drift"
        title={`The project yardsticks and each decision, at ${repo.beforeDate} and now`}
        id="drift"
        aside={<SeriesLegend sponsorDate={repo.sponsorDate} adoptionDate={repo.adoptionDate} />}
      />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {YARDSTICKS.map((k) => (
          <YardstickCard
            key={k.key}
            repo={repo}
            label={k.label}
            hint={k.hint}
            y={repo.yardsticks[k.key]}
          />
        ))}
      </div>
      <h3 className="font-semibold">Per decision</h3>
      <DecisionDrift repo={repo} />
    </section>
  );
}
