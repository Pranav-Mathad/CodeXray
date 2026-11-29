// Where a model is used: the three jobs, the checks a judgement passes before it is shown,
// and the usage ledger with every logged call, its tokens and its cost.
import type { ReactNode } from "react";
import { AiBadge, ComputedMark } from "../../components/cx/badges";
import { Panel, SectionHead } from "../../components/cx/primitives";
import { fmt } from "../../cx/meta";
import type { UsageRow } from "../../cx/types";

/** The three jobs a model does, by stored job letter. */
export const JOBS: Record<UsageRow["job"], string> = {
  A: "Read written decisions",
  B: "Judge an exception",
  C: "Describe a module",
};

const JOB_DETAIL: { job: UsageRow["job"]; given: string; returns: string }[] = [
  {
    job: "A",
    given: "One decision source at a time.",
    returns:
      "A proposed rule in one of four fixed shapes, or “not checkable”. Each rule is tested by code and reviewed by a person before it can produce a finding.",
  },
  {
    job: "B",
    given:
      "One finding at a time: its facts, the strongest links around it, its history and a few numbered code slices.",
    returns:
      "A verdict, one checkable claim and one structured fix. The verdict is the majority of three calls.",
  },
  {
    job: "C",
    given: "The module's public names, its neighbouring modules and its most-changed files.",
    returns: "Two sentences and three cited responsibilities.",
  },
];

const CHECKS = [
  "The answer ended normally and has the fixed shape.",
  "The verdict is one allowed for the finding's type.",
  "Every citation points at lines inside the code it was given.",
  "Every number equals a stored fact or a cited line number.",
  "Every code name appears in the cited code, a path or the facts.",
  "Length and wording stay within fixed limits.",
];

export const usd = (n: number) => `$${n.toFixed(3)}`;

export function AiUse({ rows }: { rows: UsageRow[] }) {
  return (
    <section className="flex flex-col gap-6" aria-labelledby="ai-use">
      <SectionHead title="Where an AI model is used" id="ai-use" />
      <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
        Three jobs, each one where reading prose is needed. Text a model wrote carries the{" "}
        <AiBadge className="mx-0.5 align-middle" /> badge; everything else is{" "}
        <ComputedMark className="align-middle" />.
      </p>
      <dl className="grid gap-px overflow-hidden rounded-lg border bg-border md:grid-cols-3">
        {JOB_DETAIL.map((j) => (
          <div key={j.job} className="flex flex-col gap-2 bg-card p-4">
            <dt className="text-sm font-medium">
              <span className="font-mono text-muted-foreground">{j.job}</span> · {JOBS[j.job]}
            </dt>
            <dd className="flex flex-col gap-1.5 text-xs leading-relaxed text-muted-foreground">
              <p>
                <span className="text-foreground">Given:</span> {j.given}
              </p>
              <p>
                <span className="text-foreground">Returns:</span> {j.returns}
              </p>
            </dd>
          </div>
        ))}
      </dl>
      <div className="flex max-w-3xl flex-col gap-2">
        <h3 className="text-sm font-semibold">
          Before a judgement is shown, it must pass every check
        </h3>
        <ul className="flex flex-col gap-1 text-sm leading-relaxed text-muted-foreground">
          {CHECKS.map((c) => (
            <li key={c} className="flex gap-2.5">
              <span
                className="mt-2 size-1.5 shrink-0 rounded-full bg-muted-foreground"
                aria-hidden
              />
              {c}
            </li>
          ))}
        </ul>
        <p className="text-xs leading-relaxed text-muted-foreground">
          A failed check gets one retry, except a wrong number, which is rejected. An answer that
          still fails is replaced by the computed sentence. Answers are cached, so a re-run with the
          same inputs returns the same text.
        </p>
      </div>
      <Usage rows={rows} />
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
    <div className="flex flex-col gap-3">
      <h3 className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <span className="text-sm font-semibold">Every call, logged and priced</span>
        {rows.length > 0 && (
          <span className="inline-flex items-center gap-2 text-sm font-normal text-muted-foreground">
            {fmt(sum("calls"))} calls · {usd(sum("cost"))} total <ComputedMark />
          </span>
        )}
      </h3>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No AI call is logged in this run.</p>
      ) : (
        <>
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
          <p className="text-xs text-muted-foreground">
            A job without a row has no call logged in this run&apos;s ledger.
          </p>
        </>
      )}
    </div>
  );
}
