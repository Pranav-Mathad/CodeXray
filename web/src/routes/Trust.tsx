import { Check, Minus } from "lucide-react";
import type { ReactNode } from "react";
import { ComputedMark, NotMeasured } from "../components/cx/badges";
import { FOCUS, cn } from "../components/cx/cn";
import { Panel, SectionHead } from "../components/cx/primitives";
import { useTitle } from "../components/cx/use-page";
import { commitLink, fmt, pct } from "../cx/meta";
import type { RepoBundle, StabilityRow } from "../cx/types";
import { ShowMoreButton, useShowMore } from "./decisions/show-more";
import { useRepo } from "./RepoLayout";
import { AiUse, usd } from "./trust/ai-use";
import { Ranking } from "./trust/ranking";
import { Stages } from "./trust/stages";

/** Limits shown before "Show all". */
const LIMITS_SHOWN = 5;
/** The stability target: at least 4 of the top 5 unchanged. */
const TARGET_TOP5 = 4;

/** The stability tests, by stored id. */
const TESTS: Record<string, { label: string; shows: string }> = {
  identical_rerun: { label: "Identical re-run", shows: "Same output, byte for byte" },
  fresh_ai_run: {
    label: "Fresh AI run, cache off",
    shows: "How stable the AI's verdicts are; ranking cannot change",
  },
  commits_removed_5pct: {
    label: "5% of commits removed at random, fixed seed",
    shows: "Sensitivity to history",
  },
  end_date_minus_1_month: {
    label: "End date moved back one month",
    shows: "Sensitivity to the cut-off",
  },
  weights_changed_20pct: {
    label: "Each weight changed by 20%",
    shows: "Sensitivity to our own judgement",
  },
};

/** The Approach screen: how the report was made, where a model is used, and how far to trust it. */
export function Trust() {
  const repo = useRepo();
  useTitle(`Approach · ${repo.name}`);
  const files = repo.coverage.reduce((s, c) => s + c.files, 0);
  const cost = repo.usage.reduce((s, u) => s + u.cost, 0);
  const rerun = repo.stability.find((r) => r.test === "identical_rerun");
  // Only the tiles whose value the bundle holds.
  const tiles: [string, string][] = [
    ...(repo.coverage.length > 0 ? [["files read", fmt(files)] as [string, string]] : []),
    ...(rerun
      ? [
          ["top 10 unchanged on an identical re-run", `${Math.round(rerun.top10 * 10)} of 10`] as [
            string,
            string,
          ],
        ]
      : []),
    ...(repo.usage.length > 0 ? [["AI cost", usd(cost)] as [string, string]] : []),
  ];

  return (
    <div className="flex flex-col gap-14">
      <div className="grid gap-8 lg:grid-cols-[1fr_auto] lg:items-end">
        <div className="flex max-w-3xl flex-col gap-3">
          <h2 className="text-3xl font-semibold tracking-tight text-balance">Approach</h2>
          <p className="leading-relaxed text-muted-foreground">
            How this report was made, where an AI model is used, and how much of it stays the same
            when the run is repeated.
          </p>
        </div>
        {tiles.length > 0 && (
          <dl
            className={cn(
              "grid gap-px overflow-hidden rounded-lg border bg-border font-mono",
              tiles.length === 3 ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-1 sm:grid-cols-2",
            )}
          >
            {tiles.map(([k, v]) => (
              <div key={k} className="flex min-w-[9.5rem] flex-col gap-1 bg-card px-5 py-4">
                <dt className="text-[11px] text-muted-foreground">{k}</dt>
                <dd className="text-xl font-semibold tabular">{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      <Stages repo={repo} />
      <AiUse rows={repo.usage} />
      <Ranking repo={repo} />
      <Stability rows={repo.stability} />
      <Coverage repo={repo} />
      <Limits repo={repo} />
      <RunIdentity repo={repo} />
    </div>
  );
}

type CoverageRow = RepoBundle["coverage"][number];

/** A coverage column: heading, hint, the cell, and for an agreement check its stored value. */
interface CoverageColumn {
  head: string;
  hint: string;
  cell: (c: CoverageRow) => ReactNode;
  /** Agreement checks may be absent from a run; the column is dropped when no row has a value. */
  value?: (c: CoverageRow) => number | null;
  /** How the note under the table names the check when it was not measured. */
  missing?: string;
  strong?: boolean;
}

const share = (v: number | null) => (v === null ? <NotMeasured /> : pct(v));

const COVERAGE: CoverageColumn[] = [
  { head: "files read", hint: "", cell: (c) => fmt(c.files) },
  {
    head: "with unread parts",
    hint: "Files the reader could not read completely.",
    cell: (c) => fmt(c.unread),
  },
  {
    head: "imports linked",
    hint: "Share of imports linked to a file in the project.",
    cell: (c) => pct(c.linked),
  },
  {
    head: "imports outside",
    hint: "Share of imports left outside the project, to a declared dependency.",
    cell: (c) => pct(c.outside),
  },
  {
    head: "unexplained imports",
    hint: "Imports that match neither a project file nor a declared dependency.",
    cell: (c) => fmt(c.unexplained),
    strong: true,
  },
  {
    head: "link agreement",
    hint: "Agreement with a compiler-accurate index, where the project builds.",
    cell: (c) => share(c.linkAgreement),
    value: (c) => c.linkAgreement,
    missing: "agreement with a compiler-accurate index",
  },
  {
    head: "file links agree",
    hint: "Agreement with a separate comparison linker, file links.",
    cell: (c) => share(c.fileAgreement),
    value: (c) => c.fileAgreement,
    missing: "file-link agreement with a separate linker",
  },
  {
    head: "module links agree",
    hint: "Agreement with a separate comparison linker, module links.",
    cell: (c) => share(c.moduleAgreement),
    value: (c) => c.moduleAgreement,
    missing: "module-link agreement with a separate linker",
  },
];

function Coverage({ repo }: { repo: RepoBundle }) {
  const measured = (col: CoverageColumn) =>
    !col.value || repo.coverage.some((c) => col.value!(c) !== null);
  const cols = COVERAGE.filter(measured);
  const dropped = COVERAGE.filter((col) => !measured(col)).map((col) => col.missing!);
  return (
    <section className="flex flex-col gap-3" aria-labelledby="coverage">
      <SectionHead title="What was read" id="coverage" aside={<ComputedMark />} />
      {repo.coverage.length === 0 ? (
        <p className="text-sm text-muted-foreground">No coverage record is stored in this run.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] text-sm">
            <thead>
              <tr className="border-b text-left font-mono text-[11px] text-muted-foreground">
                <th scope="col" className="py-2 pr-4 align-bottom font-normal">
                  language
                </th>
                {cols.map((col) => (
                  <th
                    key={col.head}
                    scope="col"
                    title={col.hint || undefined}
                    className="py-2 pr-4 text-right align-bottom font-normal"
                  >
                    {col.head}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="font-mono text-xs">
              {repo.coverage.map((c) => (
                <tr key={c.language} className="border-b last:border-0">
                  <th scope="row" className="py-2 pr-4 text-left font-sans text-sm font-medium">
                    {c.language}
                  </th>
                  {cols.map((col) => (
                    <td
                      key={col.head}
                      className={`py-2 pr-4 text-right tabular ${col.strong ? "font-semibold" : ""}`}
                    >
                      {col.cell(c)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground">
        Unexplained imports match neither a project file nor a declared dependency.
        {dropped.length > 0 && ` Not measured in this run: ${joinList(dropped)}.`}
      </p>
    </section>
  );
}

/** "a", "a and b", "a, b and c". */
function joinList(items: string[]): string {
  if (items.length < 2) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

function Limits({ repo }: { repo: RepoBundle }) {
  const { shown, all, toggle } = useShowMore(repo.blindSpots, LIMITS_SHOWN);
  return (
    <section className="flex min-w-0 flex-col gap-4" aria-labelledby="limits">
      <SectionHead
        title="Limits of this run"
        id="limits"
        aside={`${fmt(repo.blindSpots.length)} stated`}
      />
      {repo.blindSpots.length === 0 ? (
        <p className="text-sm text-muted-foreground">No limit is stated in this bundle.</p>
      ) : (
        <ul id="limit-list" className="flex max-w-4xl flex-col gap-2">
          {shown.map((b, i) => (
            <li
              key={i}
              className="flex gap-3 text-sm leading-relaxed text-pretty [overflow-wrap:anywhere]"
            >
              <span
                className="mt-2 size-1.5 shrink-0 rounded-full bg-muted-foreground"
                aria-hidden
              />
              {b}
            </li>
          ))}
        </ul>
      )}
      <ShowMoreButton
        total={repo.blindSpots.length}
        first={LIMITS_SHOWN}
        all={all}
        onToggle={toggle}
        noun="limits"
        controls="limit-list"
      />
    </section>
  );
}

function Stability({ rows }: { rows: StabilityRow[] }) {
  return (
    <section className="flex min-w-0 flex-col gap-4" aria-labelledby="stability">
      <SectionHead
        title="Does the ranking stay the same?"
        id="stability"
        aside={<ComputedMark />}
      />
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-relaxed text-muted-foreground">
        <span>
          Each test repeats the run with one thing changed. Target: at least {TARGET_TOP5} of the
          top 5 unchanged. RBO is rank-biased overlap at p = 0.9.
        </span>
        <span className="inline-flex items-center gap-1">
          <Check className="size-3.5 text-foreground" aria-hidden /> meets the target
        </span>
        <span className="inline-flex items-center gap-1">
          <Minus className="size-3.5" aria-hidden /> below the target
        </span>
      </p>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No stability test is stored in this run.</p>
      ) : (
        <ul className="flex max-w-4xl flex-col divide-y">
          {rows.map((s) => {
            const t = TESTS[s.test];
            const top5 = Math.round(s.top5 * 5);
            const top10 = Math.round(s.top10 * 10);
            const meets = top5 >= TARGET_TOP5;
            return (
              <li key={s.test} className="flex flex-col gap-1.5 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <span className="inline-flex items-center gap-1.5 text-sm font-medium">
                    {meets ? (
                      <Check className="size-3.5 shrink-0" aria-label="meets the target" />
                    ) : (
                      <Minus
                        className="size-3.5 shrink-0 text-muted-foreground"
                        aria-label="below the target"
                      />
                    )}
                    {t?.label ?? s.test}
                  </span>
                  <span className="font-mono text-xs tabular">
                    top-5 {top5} of 5 · top-10 {top10} of 10 · RBO{" "}
                    <span className="font-semibold">{s.rbo.toFixed(3)}</span>
                  </span>
                </div>
                <div className="h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{ width: `${s.rbo * 100}%` }}
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  {s.note ?? t?.shows ?? ""}
                  {!meets && " · below the target"}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function RunIdentity({ repo }: { repo: RepoBundle }) {
  const commit = commitLink(repo, repo.endSha);
  const rows: [string, ReactNode][] = [
    ["snapshot date", repo.snapshotDate],
    [
      "commit",
      commit ? (
        <a
          href={commit}
          target="_blank"
          rel="noreferrer"
          className={cn(
            "rounded-sm underline decoration-border underline-offset-2 hover:decoration-foreground",
            FOCUS,
          )}
        >
          {repo.endSha}
        </a>
      ) : (
        repo.endSha
      ),
    ],
    ["params hash", repo.paramsHash],
    ...(repo.rulesHash ? [["rules hash", repo.rulesHash] as [string, ReactNode]] : []),
  ];
  return (
    <section className="flex flex-col gap-4" aria-labelledby="run-identity">
      <SectionHead title="Run identity" id="run-identity" />
      <Panel className="max-w-4xl">
        <dl className="flex flex-col divide-y">
          {rows.map(([k, v]) => (
            <div
              key={k}
              className="grid gap-1 px-4 py-3 sm:grid-cols-[9rem_minmax(0,1fr)] sm:items-baseline"
            >
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="font-mono text-xs break-all tabular">{v}</dd>
            </div>
          ))}
        </dl>
      </Panel>
    </section>
  );
}
