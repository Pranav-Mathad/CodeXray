import { ArrowRight } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";
import { ComputedMark, NotMeasured } from "../components/cx/badges";
import { FOCUS, cn } from "../components/cx/cn";
import { FindingRow } from "../components/cx/finding-row";
import { Eyebrow, Panel, SectionHead, StatusDot, StatusPill } from "../components/cx/primitives";
import { Sparkline, markIndex } from "../components/cx/sparkline";
import { useTitle } from "../components/cx/use-page";
import { repoPath } from "../cx/address";
import { BATCH_LOOPS_NOTE, STATUS, STATUS_ORDER, fmt, pct, statusCounts } from "../cx/meta";
import type { Batch, RepoBundle, Status, Yardstick } from "../cx/types";
import { Structure } from "./overview/Structure";
import { TrustStrip } from "./overview/TrustStrip";
import { useRepo } from "./RepoLayout";

/** How many "got right" cards the overview shows before linking to all decisions. */
const HEALTHY_SHOWN = 3;
/** How many decisions the overview lists before linking to the Decisions tab. */
const DECISIONS_SHOWN = 8;
/** The statuses that count as not holding in the verdict sentence, worst first. */
const NOT_HOLDING: Status[] = ["broken", "slipping", "spreading"];

const linkCls = cn(
  "inline-flex items-center gap-1 rounded-sm text-foreground hover:underline",
  FOCUS,
);

export function Overview() {
  const repo = useRepo();
  useTitle(`Overview · ${repo.name}`);
  const compareDate = repo.sponsorDate ?? repo.beforeDate;

  return (
    <div className="flex flex-col gap-14">
      <div className="flex flex-col gap-6">
        <VerdictBand repo={repo} compareDate={compareDate} />
        <TrustStrip repo={repo} />
      </div>

      <section className="flex flex-col gap-2" aria-labelledby="top-findings">
        <SectionHead
          eyebrow="Ranked by size, reach, change pressure, authority and ease"
          title="What to fix first"
          id="top-findings"
          aside={
            <Link to={repoPath(repo.id, "findings")} className={linkCls}>
              All {repo.findings.length} findings <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          }
        />
        {repo.findings.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">No finding was ranked in this run.</p>
        ) : (
          <ol className="-mx-4 divide-y">
            {repo.findings.slice(0, 5).map((f) => (
              <FindingRow key={f.id} repoId={repo.id} f={f} sponsorDate={compareDate} />
            ))}
          </ol>
        )}
      </section>

      <BatchBand batch={repo.batch} />

      <Structure repo={repo} />

      <DecisionList repo={repo} compareDate={compareDate} />

      <Healthy repo={repo} />
    </div>
  );
}

// ---- verdict ----------------------------------------------------------------------------

/** "a", "a and b", "a, b and c". */
function joined(items: ReactNode[]): ReactNode {
  return items.map((item, i) => (
    <Fragment key={i}>
      {item}
      {i < items.length - 2 ? ", " : i === items.length - 2 ? " and " : ""}
    </Fragment>
  ));
}

/** The verdict of the overview, from the decisions' statuses at the end snapshot. */
export function VerdictSentence({
  counts,
  total,
}: {
  counts: Record<Status, number>;
  total: number;
}) {
  if (total === 0) return <>No decision could be checked in this run.</>;
  const failing = NOT_HOLDING.filter((s) => counts[s] > 0);
  const holding = counts.holding + counts.mostly_holding;
  if (failing.length === 0) {
    return counts.mostly_holding > 0 ? (
      <>
        All {total} checked {total === 1 ? "decision is" : "decisions are"} holding or mostly
        holding.
      </>
    ) : (
      <>
        {total === 1 ? "The one checked decision is" : `All ${total} checked decisions are`}{" "}
        holding.
      </>
    );
  }
  return (
    <>
      {joined(
        failing.map((s) => (
          <span key={s} style={{ color: STATUS[s].color }}>
            {counts[s]} {STATUS[s].label.toLowerCase()}
          </span>
        )),
      )}
      <span className="text-muted-foreground">
        {" — "}
        {holding} of {total} still holding.
      </span>
    </>
  );
}

/** Formats a yardstick value; both values of one yardstick share the number of decimals. */
function formatter(y: Yardstick): (v: number) => string {
  if (y.unit === "share") return (v) => pct(v);
  if (y.unit === "pairs" || y.unit === "links" || y.unit === "decisions") return (v) => fmt(v);
  const values = [y.now, y.before].filter((v): v is number => v !== null);
  const decimals = values.some((v) => v !== 0 && Math.abs(v) < 0.1) ? 3 : 2;
  return (v) => v.toFixed(decimals);
}

function YardstickRow({
  label,
  hint,
  y,
  compareDate,
}: {
  label: string;
  hint: string;
  y: Yardstick;
  compareDate: string;
}) {
  const f = formatter(y);
  const change =
    y.now === null || y.before === null
      ? null
      : y.now > y.before
        ? "up"
        : y.now < y.before
          ? "down"
          : "same";
  const values = y.series.map((p) => p.value);
  return (
    <div className="flex items-center justify-between gap-4 bg-card p-5">
      <div className="flex min-w-0 flex-col gap-1">
        <dt className="text-sm font-medium">{label}</dt>
        <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>
      </div>
      <dd className="flex shrink-0 flex-col items-end gap-1">
        <Sparkline
          values={values}
          mark={markIndex(
            y.series.map((p) => p.date),
            compareDate,
          )}
          width={84}
          height={22}
          color={change === "up" ? "var(--accent)" : "var(--primary)"}
          label={`${label} at each snapshot, ${y.series[0]?.date ?? ""} to ${y.series.at(-1)?.date ?? ""}`}
        />
        {y.now === null ? (
          <NotMeasured />
        ) : (
          <span className="font-mono text-2xl font-semibold tabular">{f(y.now)}</span>
        )}
        {y.before === null ? (
          <span className="font-mono text-[11px] text-muted-foreground">
            no value at {compareDate.slice(0, 7)}
          </span>
        ) : (
          <span
            title={`Value at ${compareDate}`}
            className={cn(
              "font-mono text-[11px] tabular",
              change === "up" ? "text-accent" : "text-muted-foreground",
            )}
            style={change === "down" ? { color: STATUS.holding.color } : undefined}
          >
            {change === "up" ? "▲ " : change === "down" ? "▼ " : ""}
            {change === "same" ? "unchanged from" : "from"} {f(y.before)}
          </span>
        )}
      </dd>
    </div>
  );
}

function VerdictBand({ repo, compareDate }: { repo: RepoBundle; compareDate: string }) {
  const counts = statusCounts(repo.decisions);
  const total = repo.decisions.length;
  const y = repo.yardsticks;
  return (
    <section className="cx-rise grid gap-8 lg:grid-cols-[1.15fr_1fr]" aria-labelledby="verdict">
      <div className="flex flex-col gap-6">
        <Eyebrow>
          Verdict · {total} {total === 1 ? "decision" : "decisions"} checked
        </Eyebrow>
        <h2
          id="verdict"
          className="text-3xl leading-[1.12] font-semibold tracking-tight text-balance md:text-[2.6rem]"
        >
          <VerdictSentence counts={counts} total={total} />
        </h2>
        {total > 0 && (
          <div className="flex flex-col gap-2">
            <div
              className="flex h-2.5 overflow-hidden rounded-full bg-muted"
              role="img"
              aria-label={STATUS_ORDER.map(
                (s) => `${counts[s]} ${STATUS[s].label.toLowerCase()}`,
              ).join(", ")}
            >
              {STATUS_ORDER.map(
                (s) =>
                  counts[s] > 0 && (
                    <div
                      key={s}
                      style={{
                        width: `${(counts[s] / total) * 100}%`,
                        background: STATUS[s].color,
                      }}
                      className="border-r-2 border-background last:border-r-0"
                    />
                  ),
              )}
            </div>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {STATUS_ORDER.map((s) => (
                <li key={s} className="flex items-center gap-1.5" title={STATUS[s].hint}>
                  <StatusDot status={s} />
                  {STATUS[s].label}{" "}
                  <span className="font-mono text-foreground tabular">{counts[s]}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="max-w-xl text-sm leading-relaxed text-muted-foreground">
          {repo.adoptionDate ? (
            <>
              The team adopted AI coding tools around{" "}
              <span className="font-mono text-foreground">{repo.adoptionDate.slice(0, 7)}</span>
              .{" "}
            </>
          ) : (
            <>No adoption date of AI coding tools was detected in this run. </>
          )}
          Everything below compares the code before and after{" "}
          <span className="font-mono text-foreground">{compareDate.slice(0, 7)}</span>.
        </p>
      </div>

      <dl className="grid gap-px self-start overflow-hidden rounded-lg border bg-border">
        <YardstickRow
          label="Links against the grain"
          hint="Share of links between modules that point against the main direction of dependencies."
          y={y.againstGrainShare}
          compareDate={compareDate}
        />
        <YardstickRow
          label="Module pairs using each other"
          hint="Two modules that depend on each other cannot be changed or tested alone."
          y={y.twoWayPairs}
          compareDate={compareDate}
        />
        <YardstickRow
          label="Exceptions per 1,000 lines"
          hint="Decision exceptions per 1,000 lines of code, for the decisions that apply."
          y={y.perKloc}
          compareDate={compareDate}
        />
      </dl>
    </section>
  );
}

// ---- decisions --------------------------------------------------------------------------

function DecisionList({ repo, compareDate }: { repo: RepoBundle; compareDate: string }) {
  const ordered = [...repo.decisions].sort(
    (a, b) =>
      STATUS[a.status].order - STATUS[b.status].order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const shown = ordered.slice(0, DECISIONS_SHOWN);
  const total = ordered.length;
  return (
    <section className="flex min-w-0 flex-col gap-4" aria-labelledby="overview-decisions">
      <SectionHead
        eyebrow={
          total > shown.length
            ? `Decisions · ${shown.length} of ${total}, not holding first`
            : "Decisions · not holding first"
        }
        title="Rules the code is meant to keep"
        id="overview-decisions"
        aside={
          <Link to={repoPath(repo.id, "decisions")} className={linkCls}>
            All {total} {total === 1 ? "decision" : "decisions"}{" "}
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        }
      />
      {total === 0 ? (
        <p className="text-sm text-muted-foreground">No decision could be checked in this run.</p>
      ) : (
        <ul className="flex flex-col divide-y">
          {shown.map((d) => {
            const values = d.series.map((s) => s.conformance);
            const lo = Math.min(0.75, ...values);
            return (
              <li
                key={d.id}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-3 sm:grid-cols-[7.5rem_minmax(0,1fr)_auto_auto]"
              >
                <span className="order-3 sm:order-none">
                  <StatusPill status={d.status} />
                </span>
                <p className="text-sm leading-snug text-pretty [overflow-wrap:anywhere]">
                  {d.statement}
                </p>
                <span className="hidden w-[72px] sm:block">
                  <Sparkline
                    values={values}
                    mark={markIndex(
                      d.series.map((s) => s.date),
                      compareDate,
                    )}
                    width={72}
                    height={20}
                    color={STATUS[d.status].color}
                    domain={[lo, 1]}
                    label={`Conformance at each snapshot for ${d.id}`}
                  />
                  {values.length < 2 && (
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {values.length === 1 ? "one snapshot" : "no series"}
                    </span>
                  )}
                </span>
                <span className="text-right font-mono text-sm font-semibold tabular">
                  {pct(d.conformance)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

// ---- simulated fix batch ----------------------------------------------------------------

function BatchBand({ batch }: { batch: Batch | null }) {
  return (
    <section aria-labelledby="batch">
      <Panel className="graph-paper grid gap-6 bg-ink p-6 text-ink-foreground md:grid-cols-[1fr_auto] md:items-center md:p-8">
        <div className="flex flex-col gap-2">
          <p className="flex items-center gap-3 font-mono text-[11px] tracking-[0.14em] uppercase opacity-60">
            Simulated fix batch
          </p>
          {batch ? (
            <>
              <h2 id="batch" className="text-2xl font-semibold tracking-tight text-balance">
                Apply the {fmt(batch.fixesApplied)} simulated{" "}
                {batch.fixesApplied === 1 ? "fix" : "fixes"} and module loops{" "}
                {batch.loopsAfter === batch.loopsBefore
                  ? `stay at ${fmt(batch.loopsBefore)}`
                  : `go from ${fmt(batch.loopsBefore)} to ${fmt(batch.loopsAfter)}`}
                .
              </h2>
              <p className="max-w-2xl text-sm leading-relaxed opacity-70">
                Every cheap-loop fix whose own simulation succeeded with no new exception is applied
                together, on a copy of the module map. Nothing is applied to the code.
                {batch.fixesSkipped > 0 &&
                  ` ${fmt(batch.fixesSkipped)} ${batch.fixesSkipped === 1 ? "fix was" : "fixes were"} left out.`}
                {batch.newExceptions.length > 0 &&
                  ` The batch creates ${fmt(batch.newExceptions.length)} new ${batch.newExceptions.length === 1 ? "exception" : "exceptions"}.`}{" "}
                {BATCH_LOOPS_NOTE}
              </p>
            </>
          ) : (
            <h2 id="batch" className="text-2xl font-semibold tracking-tight text-balance">
              Not simulated in this run.
            </h2>
          )}
        </div>
        {batch && (
          <dl className="grid grid-cols-3 gap-x-6 gap-y-4 font-mono sm:grid-cols-5">
            {(
              [
                ["loops", `${fmt(batch.loopsBefore)}→${fmt(batch.loopsAfter)}`],
                ["links cut", fmt(batch.linksRemoved)],
                ["links added", fmt(batch.linksAdded)],
                ["applied", fmt(batch.fixesApplied)],
                ["skipped", fmt(batch.fixesSkipped)],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="flex flex-col gap-1">
                <dt className="text-[11px] opacity-60">{k}</dt>
                <dd className="text-2xl font-semibold tabular">{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </Panel>
    </section>
  );
}

// ---- healthy ----------------------------------------------------------------------------

function Healthy({ repo }: { repo: RepoBundle }) {
  if (repo.healthy.length === 0) return null;
  const shown = repo.healthy.slice(0, HEALTHY_SHOWN);
  return (
    <section className="flex flex-col gap-4" aria-labelledby="healthy">
      <SectionHead
        eyebrow="Still holding"
        title="What the team got right"
        id="healthy"
        aside={
          repo.healthy.length > shown.length && (
            <Link to={repoPath(repo.id, "decisions")} className={linkCls}>
              All {repo.healthy.length} holding decisions{" "}
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          )
        }
      />
      <ul className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {shown.map((h) => {
          const d = repo.decisions.find((x) => x.id === h.decisionId);
          return (
            <li
              key={h.decisionId}
              className="flex min-w-0 flex-col gap-2 rounded-lg border bg-card p-4"
            >
              <div className="flex items-center justify-between gap-2">
                {d && <StatusPill status={d.status} />}
                {d && (
                  <span className="font-mono text-sm font-semibold tabular">
                    {pct(d.conformance)}
                  </span>
                )}
              </div>
              <p className="text-sm font-medium text-pretty">{d?.statement ?? h.decisionId}</p>
              <p className="text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
                {h.evidence} <ComputedMark className="ml-0.5 align-middle" />
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
