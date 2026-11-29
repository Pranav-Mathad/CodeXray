// Architectural drift (spec.md §12.2): the project yardsticks and each decision's numbers at
// the before date and now, with their stored series. Values are read, never recounted.
import { ComputedMark } from "../../components/cx/badges";
import { Panel, SectionHead, StatusPill } from "../../components/cx/primitives";
import { SeriesChart, SeriesLegend } from "../../components/cx/series-chart";
import { STATUS, fmt, pct } from "../../cx/meta";
import type { Decision, RepoBundle, SeriesPoint, Yardstick } from "../../cx/types";
import { ShowMoreButton, useShowMore } from "../decisions/show-more";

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
  return (
    <Panel className="flex min-w-0 flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h4 className="text-sm font-medium">{label}</h4>
          <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-0.5">
          {y.now !== null && (
            <span className="font-mono text-2xl font-semibold tabular">{f(y.now)}</span>
          )}
          {y.before !== null && (
            <span className="font-mono text-[11px] text-muted-foreground tabular">
              {f(y.before)} at {repo.beforeDate}
            </span>
          )}
        </div>
      </div>
      <SeriesChart
        series={y.series}
        sponsorDate={repo.sponsorDate}
        adoptionDate={repo.adoptionDate}
        height={56}
        label={`${label} at each snapshot`}
      />
      {adoption && end && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          After adoption, from the {adoption.date} snapshot to {end.date}, it changed from{" "}
          <span className="font-mono text-foreground tabular">{f(adoption.value)}</span> to{" "}
          <span className="font-mono text-foreground tabular">{f(end.value)}</span>.{" "}
          <ComputedMark className="align-middle" />
        </p>
      )}
    </Panel>
  );
}

/** Decisions shown before "Show all". */
const RULES_SHOWN = 8;

/** The stored check at the before date, or null when the rule was not checked then. */
const beforePoint = (repo: RepoBundle, d: Decision) =>
  d.series.find((p) => p.date === repo.beforeDate) ?? null;

/** Not holding, or its conformance reads differently at the before date and now. */
function needsAttention(repo: RepoBundle, d: Decision): boolean {
  const before = beforePoint(repo, d);
  return (
    d.status !== "holding" || (before !== null && pct(before.conformance) !== pct(d.conformance))
  );
}

function DecisionDrift({ repo }: { repo: RepoBundle }) {
  // Decisions that need attention first, then by status and id.
  const list = [...repo.decisions].sort(
    (a, b) =>
      Number(needsAttention(repo, b)) - Number(needsAttention(repo, a)) ||
      STATUS[a.status].order - STATUS[b.status].order ||
      byText(a.id, b.id),
  );
  const { shown, all, toggle } = useShowMore(list, RULES_SHOWN);
  if (list.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">No decision could be checked in this run.</p>
    );
  }
  const th = "px-4 py-2.5 font-normal whitespace-nowrap";
  return (
    <div className="flex flex-col gap-3">
      <Panel className="overflow-x-auto">
        <table className="w-full min-w-[920px] text-sm">
          <caption className="sr-only">
            Each decision's conformance and exceptions per 1,000 lines at {repo.beforeDate} and at
            the end snapshot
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
          <tbody id="rule-drift">
            {shown.map((d) => {
              const before = beforePoint(repo, d);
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
      <ShowMoreButton
        total={list.length}
        first={RULES_SHOWN}
        all={all}
        onToggle={toggle}
        noun="decisions"
        controls="rule-drift"
      />
    </div>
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
        {YARDSTICKS.filter((k) => {
          const y = repo.yardsticks[k.key];
          return y.now !== null || y.series.length > 0;
        }).map((k) => (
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
