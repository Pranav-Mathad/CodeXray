import { ArrowLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { AiBadge, ComputedMark } from "../components/cx/badges";
import { FOCUS, cn } from "../components/cx/cn";
import { Eyebrow, StatusDot, StatusPill } from "../components/cx/primitives";
import { Sparkline, markIndex } from "../components/cx/sparkline";
import { useTitle } from "../components/cx/use-page";
import { findingPath, repoPath } from "../cx/address";
import { SHAPE, SOURCE, STATUS, STATUS_ORDER, fmt, hostLink, pct, statusCounts } from "../cx/meta";
import type { Decision, RepoBundle, SourceKind, WrittenDecision } from "../cx/types";
import { ShowMoreButton, useShowMore } from "./decisions/show-more";
import { useRepo } from "./RepoLayout";

/** Written, not checkable statements shown before "Show all". */
const WRITTEN_SHOWN = 10;
/** Width of a decision's trend line, in CSS pixels. */
const TREND_W = 160;

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const sourceLinkCls = cn(
  "rounded-sm text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground",
  FOCUS,
);
const summaryBase = cn(
  "inline-flex cursor-pointer list-none items-center gap-1 rounded-sm text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden",
  FOCUS,
);

/** The decisions page (spec.md §10.2 screen 1): every checked decision as one compact row. */
export function Decisions() {
  const repo = useRepo();
  useTitle(`Decisions checked · ${repo.name}`);
  const compareDate = repo.sponsorDate ?? repo.beforeDate;
  const list = [...repo.decisions].sort(
    (a, b) => STATUS[a.status].order - STATUS[b.status].order || byText(a.id, b.id),
  );

  return (
    <div className="flex flex-col gap-8">
      <div className="flex max-w-3xl flex-col gap-3">
        <Link
          to={repoPath(repo.id)}
          className={cn(
            "inline-flex items-center gap-1 self-start rounded-sm text-sm text-muted-foreground hover:text-foreground hover:underline",
            FOCUS,
          )}
        >
          <ArrowLeft className="size-3.5" aria-hidden /> Back to the report
        </Link>
        <Eyebrow>Decisions · {fmt(list.length)} checked</Eyebrow>
        <h2 className="text-3xl font-semibold tracking-tight text-balance">Decisions checked</h2>
        <p className="leading-relaxed text-muted-foreground">
          Decisions come from what the project enforces in its build and tests, what its documents
          say, and habits the code measurably keeps; conformance is the share of links where a
          decision could apply and is kept.
        </p>
      </div>

      {list.length === 0 ? (
        <p className="text-sm text-muted-foreground">No decision could be checked in this run.</p>
      ) : (
        <section className="flex flex-col gap-2" aria-label="Checked decisions">
          <StatusLegend decisions={list} compareDate={compareDate} />
          <ul className="flex flex-col divide-y border-y">
            {list.map((d) => (
              <RuleRow key={d.id} repo={repo} d={d} compareDate={compareDate} />
            ))}
          </ul>
        </section>
      )}

      <Written repo={repo} />
    </div>
  );
}

/** The statuses with their counts on one line; each status's test is in its tooltip. */
function StatusLegend({ decisions, compareDate }: { decisions: Decision[]; compareDate: string }) {
  const counts = statusCounts(decisions);
  return (
    <ul
      aria-label="Status legend"
      className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground"
    >
      {STATUS_ORDER.map((s) => (
        <li key={s} className="flex items-center gap-1.5" title={STATUS[s].hint}>
          <StatusDot status={s} />
          <span className="text-foreground">{STATUS[s].label}</span>
          <span className="font-mono tabular">{counts[s]}</span>
        </li>
      ))}
      <li className="font-mono text-[11px]">dashed line on a trend: {compareDate}</li>
    </ul>
  );
}

/** Who wrote the decision's statement: the AI badge, the computed mark, or "by hand". */
function Origin({ d }: { d: Pick<Decision, "proposedBy"> }) {
  if (d.proposedBy === "ai") return <AiBadge className="ml-1.5 align-middle" />;
  if (d.proposedBy === "computed") return <ComputedMark className="ml-1.5 align-middle" />;
  return (
    <span className="ml-1.5 align-middle font-mono text-[10px] text-muted-foreground">
      by hand
    </span>
  );
}

/** The source as "path#Ls-e", linked to the host at the end commit when there is one. */
function SourceRef({
  repo,
  kind,
  path,
  lines,
}: {
  repo: RepoBundle;
  kind: SourceKind;
  path: string | null;
  lines: [number, number] | null;
}) {
  if (!path) return <span>{kind === "universal" ? "built-in" : SOURCE[kind]}</span>;
  const text = `${path}${lines ? (lines[0] === lines[1] ? `#L${lines[0]}` : `#L${lines[0]}-${lines[1]}`) : ""}`;
  const href = hostLink(repo, path, lines?.[0], lines?.[1]);
  return href ? (
    <a href={href} target="_blank" rel="noreferrer" className={sourceLinkCls}>
      {text}
    </a>
  ) : (
    <span className="text-foreground">{text}</span>
  );
}

function Trend({ d, compareDate }: { d: Decision; compareDate: string }) {
  const values = d.series.map((s) => s.conformance);
  const dates = d.series.map((s) => s.date);
  if (values.length === 0) return null;
  if (values.length === 1) {
    return (
      <p className="font-mono text-[11px] text-muted-foreground">one check, at {dates[0]}</p>
    );
  }
  return (
    <div className="flex w-full max-w-[160px] flex-col gap-0.5">
      <Sparkline
        values={values}
        mark={markIndex(dates, compareDate)}
        width={TREND_W}
        height={32}
        area
        color={STATUS[d.status].color}
        domain={[Math.min(0.8, ...values), 1]}
        label={`Conformance of ${d.id} from ${dates[0]} to ${dates.at(-1)}`}
      />
      <div className="flex justify-between font-mono text-[10px] text-muted-foreground">
        <span>{dates[0]!.slice(0, 7)}</span>
        <span>{dates.at(-1)!.slice(0, 7)}</span>
      </div>
    </div>
  );
}

function RuleRow({
  repo,
  d,
  compareDate,
}: {
  repo: RepoBundle;
  d: Decision;
  compareDate: string;
}) {
  const findings = repo.findings.filter((f) => f.decisionId === d.id);
  return (
    <li className="grid gap-x-6 gap-y-3 py-4 md:grid-cols-[7.5rem_minmax(0,1fr)_auto] md:items-start lg:grid-cols-[7.5rem_minmax(0,1fr)_12.5rem_10rem]">
      <div className="md:pt-0.5">
        <StatusPill status={d.status} />
      </div>
      <div className="flex min-w-0 flex-col gap-2">
        <p className="text-sm leading-snug font-medium text-pretty [overflow-wrap:anywhere]">
          {d.statement}
          <Origin d={d} />
        </p>
        {findings.length > 0 && (
          <ul className="flex flex-wrap gap-1.5" aria-label="Findings for this decision">
            {findings.map((f) => (
              <li key={f.id} className="min-w-0 max-w-full">
                <Link
                  to={findingPath(repo.id, f.slug)}
                  className={cn(
                    "inline-flex max-w-full items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-xs hover:bg-muted",
                    FOCUS,
                  )}
                >
                  <span className="font-mono text-muted-foreground">#{f.rank}</span>
                  <span className="min-w-0 truncate md:max-w-[32rem]">{f.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <RuleDetails repo={repo} d={d} />
      </div>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 md:contents">
        <div className="flex flex-col gap-0.5 md:items-end md:text-right">
          <span
            className="font-mono text-lg leading-none font-semibold tabular"
            style={{ color: d.conformance < 0.9 ? STATUS.broken.color : undefined }}
          >
            {pct(d.conformance)}
          </span>
          <span className="font-mono text-[11px] text-muted-foreground tabular lg:whitespace-nowrap">
            {fmt(d.exceptions)} of {fmt(d.opportunities)} links break it
          </span>
        </div>
        <div className="md:col-start-3 lg:col-start-auto">
          <Trend d={d} compareDate={compareDate} />
        </div>
      </div>
    </li>
  );
}

/** The technical detail of one decision, closed until asked for. */
function RuleDetails({ repo, d }: { repo: RepoBundle; d: Decision }) {
  const rows: [string, ReactNode][] = [
    ["shape", SHAPE[d.shape]],
    ...d.argList.map(({ key, values }): [string, ReactNode] => [key, values.join(", ")]),
    ["id", d.id],
    [
      "source",
      <>
        {SOURCE[d.source.kind]}
        {d.source.path && (
          <>
            {" · "}
            <SourceRef
              repo={repo}
              kind={d.source.kind}
              path={d.source.path}
              lines={d.source.lines}
            />
          </>
        )}
      </>,
    ],
  ];
  if (d.proposedBy === "ai") {
    rows.push(["proposed", d.reviewed ? "by an AI model, reviewed" : "by an AI model, not reviewed"]);
  }
  if (d.authority !== null) rows.push(["authority", d.authority.toFixed(2)]);
  rows.push(
    ["opportunities", fmt(d.opportunities)],
    ["exceptions", fmt(d.exceptions)],
    ["per 1,000 lines", d.perKloc.toFixed(2)],
    ["modules covered", fmt(d.modulesCovered)],
    ["allowed exceptions", fmt(d.allowed)],
  );
  return (
    <details className="group">
      <summary className={cn(summaryBase, "text-xs")}>
        <ChevronRight className="size-3 transition-transform group-open:rotate-90" aria-hidden />
        Details
      </summary>
      <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 rounded-md border bg-card p-3 font-mono text-[11px]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="min-w-0 [overflow-wrap:anywhere]">{v}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function Written({ repo }: { repo: RepoBundle }) {
  const { shown, all, toggle } = useShowMore(repo.written, WRITTEN_SHOWN);
  const n = repo.written.length;
  if (n === 0) return null;
  return (
    <details className="group flex flex-col gap-4 border-t pt-4">
      <summary className={cn(summaryBase, "text-sm")}>
        <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" aria-hidden />
        {fmt(n)} written {n === 1 ? "decision cannot" : "decisions cannot"} be checked by machine
      </summary>
      <div className="mt-3 flex flex-col gap-3">
        <ul id="written-list" className="flex flex-col divide-y border-y">
          {shown.map((w) => (
            <WrittenRow key={w.id} repo={repo} w={w} />
          ))}
        </ul>
        <ShowMoreButton
          total={n}
          first={WRITTEN_SHOWN}
          all={all}
          onToggle={toggle}
          noun="decisions"
          controls="written-list"
        />
      </div>
    </details>
  );
}

function WrittenRow({ repo, w }: { repo: RepoBundle; w: WrittenDecision }) {
  return (
    <li className="flex min-w-0 flex-col gap-1 py-3">
      <p className="text-sm text-pretty [overflow-wrap:anywhere]">
        &ldquo;{w.statement}&rdquo;
        {w.proposedBy === "ai" && <AiBadge className="ml-1.5 align-middle" />}
      </p>
      <p className="font-mono text-[11px] text-muted-foreground [overflow-wrap:anywhere]">
        <SourceRef repo={repo} kind={w.sourceKind} path={w.sourcePath} lines={w.lines} />
      </p>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {w.reason} <ComputedMark className="ml-0.5 align-middle" />
      </p>
    </li>
  );
}
