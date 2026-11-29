import { Check, Minus } from "lucide-react";
import type { ReactNode } from "react";
import { AiBadge, ComputedMark, NotMeasured } from "../components/cx/badges";
import { Eyebrow, Panel, SectionHead } from "../components/cx/primitives";
import { useTitle } from "../components/cx/use-page";
import { fmt, pct } from "../cx/meta";
import type { RepoBundle, StabilityRow, UsageRow } from "../cx/types";
import { ShowMoreButton, useShowMore } from "./decisions/show-more";
import { useRepo } from "./RepoLayout";

/** Blind spots shown before "Show all". */
const BLIND_SHOWN = 10;
/** The stability target of spec.md §11.3: at least 4 of the top 5 unchanged. */
const TARGET_TOP5 = 4;

/** The tests of spec.md §11.3, by stored id. */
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

/** The three AI jobs of spec.md §8.1. */
const JOBS: Record<UsageRow["job"], string> = {
  A: "Read written decisions",
  B: "Judge an exception",
  C: "Describe a module",
};

const usd = (n: number) => `$${n.toFixed(3)}`;

/** The Trust screen: what was read, how stable the ranking is, and what the AI did and cost. */
export function Trust() {
  const repo = useRepo();
  useTitle(`Trust · ${repo.name}`);
  const files = repo.coverage.reduce((s, c) => s + c.files, 0);
  const unread = repo.coverage.reduce((s, c) => s + c.unread, 0);
  const cost = repo.usage.reduce((s, u) => s + u.cost, 0);

  return (
    <div className="flex flex-col gap-14">
      <div className="grid gap-8 lg:grid-cols-[1fr_auto] lg:items-end">
        <div className="flex max-w-3xl flex-col gap-3">
          <Eyebrow>Trust</Eyebrow>
          <h2 className="text-3xl font-semibold tracking-tight text-balance">
            How much of the code was read, how stable the ranking is, and what the run cost.
          </h2>
          <p className="leading-relaxed text-muted-foreground">
            A report is only as good as what it could see. This page lists the gaps before anyone
            acts on the findings.
          </p>
        </div>
        <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border font-mono sm:grid-cols-4 lg:grid-cols-2">
          {(
            [
              ["files read", fmt(files)],
              ["with unread parts", fmt(unread)],
              ["silent-miss share", repo.silentMiss === null ? null : pct(repo.silentMiss)],
              ["AI cost", usd(cost)],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="flex min-w-[9.5rem] flex-col gap-1 bg-card px-5 py-4">
              <dt className="text-[11px] text-muted-foreground">{k}</dt>
              <dd className="text-xl font-semibold tabular">
                {v === null ? <NotMeasured className="text-[11px] font-normal" /> : v}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      <Coverage repo={repo} />

      <div className="grid gap-12 lg:grid-cols-2">
        <BlindSpots repo={repo} />
        <Stability rows={repo.stability} />
      </div>

      <Usage rows={repo.usage} />
    </div>
  );
}

function Coverage({ repo }: { repo: RepoBundle }) {
  const share = (v: number | null) => (v === null ? <NotMeasured /> : pct(v));
  const head: [string, string][] = [
    ["language", ""],
    ["files read", ""],
    ["files with unread parts", "Files the reader could not read completely."],
    ["imports linked", "Share of imports linked to a file in the project."],
    ["imports outside", "Share of imports left outside the project, to a declared dependency."],
    [
      "unexplained imports",
      "Imports that match neither a project file nor a declared dependency: the silent-miss count.",
    ],
    ["link agreement", "Agreement with a compiler-accurate index, where the project builds."],
    ["file links agree", "Agreement with a separate language-specific linker, file links."],
    ["module links agree", "Agreement with a separate language-specific linker, module links."],
  ];
  return (
    <section className="flex flex-col gap-4" aria-labelledby="coverage">
      <SectionHead
        eyebrow="Coverage"
        title="Files read and linked, by language"
        id="coverage"
        aside={
          <span className="inline-flex flex-wrap items-center gap-2">
            File and module agreement are against comparison linkers, not a compiler.
            <ComputedMark />
          </span>
        }
      />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[960px] text-sm">
          <thead>
            <tr className="border-b text-left font-mono text-[11px] text-muted-foreground">
              {head.map(([h, hint], i) => (
                <th
                  key={h}
                  scope="col"
                  title={hint || undefined}
                  className={`py-2 pr-4 align-bottom font-normal ${i > 0 ? "text-right" : ""}`}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="font-mono text-xs">
            {repo.coverage.map((c) => (
              <tr key={c.language} className="border-b last:border-0">
                <th scope="row" className="py-3 pr-4 text-left font-sans text-sm font-medium">
                  {c.language}
                </th>
                <td className="py-3 pr-4 text-right tabular">{fmt(c.files)}</td>
                <td className="py-3 pr-4 text-right tabular">{fmt(c.unread)}</td>
                <td className="py-3 pr-4 text-right tabular">{pct(c.linked)}</td>
                <td className="py-3 pr-4 text-right tabular">{pct(c.outside)}</td>
                <td className="py-3 pr-4 text-right font-semibold tabular">{fmt(c.unexplained)}</td>
                <td className="py-3 pr-4 text-right">{share(c.linkAgreement)}</td>
                <td className="py-3 pr-4 text-right">{share(c.fileAgreement)}</td>
                <td className="py-3 pr-4 text-right">{share(c.moduleAgreement)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="grid gap-x-8 gap-y-1.5 text-xs leading-relaxed text-muted-foreground md:grid-cols-2">
        {head
          .filter(([, hint]) => hint)
          .map(([h, hint]) => (
            <div key={h} className="flex gap-2">
              <dt className="shrink-0 font-mono text-foreground">{h}</dt>
              <dd>{hint}</dd>
            </div>
          ))}
      </dl>
    </section>
  );
}

function BlindSpots({ repo }: { repo: RepoBundle }) {
  const { shown, all, toggle } = useShowMore(repo.blindSpots, BLIND_SHOWN);
  return (
    <section className="flex min-w-0 flex-col gap-4" aria-labelledby="blind">
      <SectionHead
        eyebrow="Blind spots and limits"
        title="What this run cannot see"
        id="blind"
        aside={`${fmt(repo.blindSpots.length)} stated`}
      />
      {repo.blindSpots.length === 0 ? (
        <p className="text-sm text-muted-foreground">No limit is stated in this bundle.</p>
      ) : (
        <ul id="blind-list" className="flex flex-col gap-2">
          {shown.map((b, i) => (
            <li
              key={i}
              className="flex gap-3 rounded-md border border-dashed p-3 text-sm leading-relaxed [overflow-wrap:anywhere]"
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
        first={BLIND_SHOWN}
        all={all}
        onToggle={toggle}
        noun="limits"
        controls="blind-list"
      />
    </section>
  );
}

function Stability({ rows }: { rows: StabilityRow[] }) {
  return (
    <section className="flex min-w-0 flex-col gap-4" aria-labelledby="stability">
      <SectionHead
        eyebrow="Stability"
        title="Does the ranking survive perturbation?"
        id="stability"
        aside={<ComputedMark />}
      />
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-relaxed text-muted-foreground">
        <span>
          Target: at least {TARGET_TOP5} of the top 5 unchanged under each test. RBO is rank-biased
          overlap at p = 0.9.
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
        <ul className="flex flex-col divide-y">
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

function Usage({ rows }: { rows: UsageRow[] }) {
  const sorted = [...rows].sort((a, b) =>
    a.job < b.job ? -1 : a.job > b.job ? 1 : a.model < b.model ? -1 : a.model > b.model ? 1 : 0,
  );
  const sum = (k: "calls" | "cached" | "tokensIn" | "tokensOut" | "cachedInputTokens" | "cost") =>
    rows.reduce((s, u) => s + u[k], 0);
  const cell = "px-4 py-3 text-right tabular";
  const head = [
    "job",
    "model",
    "calls",
    "cached calls",
    "tokens in",
    "tokens out",
    "cached input tokens",
    "cost (USD)",
  ];
  const row = (k: string, cells: ReactNode[], strong = false) => (
    <tr key={k} className={strong ? "font-semibold" : "border-b"}>
      {cells.map((c, i) => (
        <td key={i} className={i < 2 ? "px-4 py-3 text-left" : cell}>
          {c}
        </td>
      ))}
    </tr>
  );
  return (
    <section className="flex flex-col gap-4" aria-labelledby="usage">
      <SectionHead
        eyebrow="AI usage ledger"
        title="Every AI call, logged and priced"
        id="usage"
        aside={
          <span className="inline-flex flex-wrap items-center gap-2">
            {fmt(sum("calls"))} calls · {usd(sum("cost"))} total <ComputedMark />
          </span>
        }
      />
      <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
        Text written by an AI model carries the <AiBadge className="mx-0.5 align-middle" /> badge:
        proposed rules (job A), verdicts, claims and fixes on findings (job B), and module
        descriptions (job C). Detection, counting and ranking use no AI.
      </p>
      {rows.length === 0 ? (
        <Panel className="p-5 text-sm text-muted-foreground">
          No AI call is logged in this run.
        </Panel>
      ) : (
        <Panel className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="border-b font-mono text-[11px] text-muted-foreground">
                {head.map((h, i) => (
                  <th
                    key={h}
                    scope="col"
                    className={`px-4 py-2.5 font-normal ${i < 2 ? "text-left" : "text-right"}`}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="font-mono text-xs">
              {sorted.map((u) =>
                row(`${u.job}-${u.model}`, [
                  <span className="font-sans text-sm">
                    {u.job} · {JOBS[u.job]}
                  </span>,
                  <span className="text-muted-foreground">{u.model}</span>,
                  fmt(u.calls),
                  fmt(u.cached),
                  fmt(u.tokensIn),
                  fmt(u.tokensOut),
                  fmt(u.cachedInputTokens),
                  usd(u.cost),
                ]),
              )}
              {row(
                "total",
                [
                  <span className="font-sans text-sm">Total</span>,
                  "",
                  fmt(sum("calls")),
                  fmt(sum("cached")),
                  fmt(sum("tokensIn")),
                  fmt(sum("tokensOut")),
                  fmt(sum("cachedInputTokens")),
                  usd(sum("cost")),
                ],
                true,
              )}
            </tbody>
          </table>
        </Panel>
      )}
      <p className="text-xs text-muted-foreground">
        A job without a row has no call logged in this run&apos;s ledger.
      </p>
    </section>
  );
}
