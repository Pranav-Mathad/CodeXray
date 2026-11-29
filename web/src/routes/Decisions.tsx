import { ArrowRight } from "lucide-react";
import { Link } from "react-router";
import { AiBadge, ComputedMark, NotMeasured } from "../components/cx/badges";
import { FOCUS, cn } from "../components/cx/cn";
import { FindingRow } from "../components/cx/finding-row";
import { Chip, Eyebrow, SectionHead, StatusDot, StatusPill } from "../components/cx/primitives";
import { Sparkline, markIndex } from "../components/cx/sparkline";
import { useTitle } from "../components/cx/use-page";
import { findingPath, repoPath } from "../cx/address";
import { SHAPE, SOURCE, STATUS, STATUS_ORDER, fmt, hostLink, pct, statusCounts } from "../cx/meta";
import type { Decision, RepoBundle, SourceKind, WrittenDecision } from "../cx/types";
import { ShowMoreButton, useShowMore } from "./decisions/show-more";
import { useRepo } from "./RepoLayout";

/** Written, not checkable statements shown before "Show all". */
const WRITTEN_SHOWN = 10;
/** Ranked findings shown below the decisions. */
const FINDINGS_SHOWN = 5;

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const linkCls = cn(
  "inline-flex items-center gap-1 rounded-sm text-foreground hover:underline",
  FOCUS,
);
const sourceLinkCls = cn(
  "rounded-sm text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground",
  FOCUS,
);

/** The Decisions screen (spec.md §10.2 screen 1): every rule, then what to fix first. */
export function Decisions() {
  const repo = useRepo();
  useTitle(`Decisions · ${repo.name}`);
  const compareDate = repo.sponsorDate ?? repo.beforeDate;
  const list = [...repo.decisions].sort(
    (a, b) => STATUS[a.status].order - STATUS[b.status].order || byText(a.id, b.id),
  );

  return (
    <div className="flex flex-col gap-12">
      <div className="flex max-w-3xl flex-col gap-3">
        <Eyebrow>
          Decisions · {fmt(list.length)} checked
          {repo.written.length > 0 && ` · ${fmt(repo.written.length)} not checkable`}
        </Eyebrow>
        <h2 className="text-3xl font-semibold tracking-tight text-balance">
          Each rule is one of four shapes, checked against every link in the code.
        </h2>
        <p className="leading-relaxed text-muted-foreground">
          Rules come from what the project enforces in its build, what its docs say, and habits the
          code measurably keeps. Conformance is the share of links where the rule could apply and is
          kept.
        </p>
      </div>

      <StatusLegend decisions={list} compareDate={compareDate} />

      {list.length === 0 ? (
        <p className="text-sm text-muted-foreground">No decision could be checked in this run.</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {list.map((d) => (
            <DecisionCard key={d.id} repo={repo} d={d} compareDate={compareDate} />
          ))}
        </ul>
      )}

      <section className="flex flex-col gap-2" aria-labelledby="fix-first">
        <SectionHead
          eyebrow="Exceptions, ranked by size, reach, change pressure, authority and ease"
          title="What to fix first"
          id="fix-first"
          aside={
            repo.findings.length > 0 && (
              <Link to={repoPath(repo.id, "findings")} className={linkCls}>
                All {fmt(repo.findings.length)} findings{" "}
                <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            )
          }
        />
        {repo.findings.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground">No finding was ranked in this run.</p>
        ) : (
          <ol className="-mx-4 divide-y">
            {repo.findings.slice(0, FINDINGS_SHOWN).map((f) => (
              <FindingRow key={f.id} repoId={repo.id} f={f} sponsorDate={compareDate} />
            ))}
          </ol>
        )}
      </section>

      <Written repo={repo} />
    </div>
  );
}

function StatusLegend({ decisions, compareDate }: { decisions: Decision[]; compareDate: string }) {
  const counts = statusCounts(decisions);
  return (
    <div className="flex flex-col gap-2 border-y py-3">
      <p className="font-mono text-[11px] tracking-[0.14em] text-muted-foreground uppercase">
        Legend
      </p>
      <ul className="grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {STATUS_ORDER.map((s) => (
          <li key={s} className="flex items-start gap-2">
            <StatusDot status={s} className="mt-1" />
            <span className="flex flex-col gap-0.5">
              <span className="font-medium">
                {STATUS[s].label}{" "}
                <span className="font-mono text-muted-foreground tabular">{counts[s]}</span>
              </span>
              <span className="leading-snug text-muted-foreground">{STATUS[s].hint}</span>
            </span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        Statuses are checked in this order and the first match wins (spec §9.2). Each trend line
        runs over the stored snapshots; the dashed line marks{" "}
        <span className="font-mono text-foreground">{compareDate}</span>.
      </p>
    </div>
  );
}

function Provenance({ d }: { d: Pick<Decision, "proposedBy" | "reviewed"> }) {
  if (d.proposedBy === "ai") {
    return (
      <span className="inline-flex items-center gap-1.5">
        <Chip tone={d.reviewed ? "grain" : "default"}>
          {d.reviewed ? "AI-proposed · reviewed" : "AI-proposed · unreviewed"}
        </Chip>
        <AiBadge />
      </span>
    );
  }
  return <Chip>{d.proposedBy === "computed" ? "computed" : "written by hand"}</Chip>;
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

function DecisionCard({
  repo,
  d,
  compareDate,
}: {
  repo: RepoBundle;
  d: Decision;
  compareDate: string;
}) {
  const findings = repo.findings.filter((f) => f.decisionId === d.id);
  const values = d.series.map((s) => s.conformance);
  const dates = d.series.map((s) => s.date);
  const mark = markIndex(dates, compareDate);
  const width = 240;
  // Where the sparkline draws the dashed mark, as a share of its width.
  const markAt =
    mark !== undefined && values.length > 1
      ? (2 + (mark * (width - 4)) / (values.length - 1)) / width
      : null;
  return (
    <li className="grid gap-6 rounded-lg border bg-card p-5 lg:grid-cols-[1fr_17rem]">
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill status={d.status} />
          <Chip tone="ink">{SHAPE[d.shape]}</Chip>
          <Chip>{SOURCE[d.source.kind]}</Chip>
          <Provenance d={d} />
        </div>
        <h3 className="text-lg leading-snug font-medium text-pretty [overflow-wrap:anywhere]">
          {d.statement}
        </h3>
        <p className="font-mono text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]">
          {d.id} · source{" "}
          <SourceRef repo={repo} kind={d.source.kind} path={d.source.path} lines={d.source.lines} />{" "}
          · authority{" "}
          {d.authority === null ? (
            <NotMeasured />
          ) : (
            <span className="text-foreground tabular">{d.authority.toFixed(2)}</span>
          )}
        </p>
        {d.argList.length > 0 && (
          <dl className="flex flex-col gap-0.5 font-mono text-[11px] leading-relaxed text-muted-foreground">
            {d.argList.map(({ key, values: v }) => (
              <div key={key} className="flex gap-2">
                <dt className="shrink-0">{key} =</dt>
                <dd className="min-w-0 text-foreground [overflow-wrap:anywhere]">{v.join(", ")}</dd>
              </div>
            ))}
          </dl>
        )}
        <dl className="mt-1 grid grid-cols-2 gap-x-6 gap-y-3 font-mono text-xs sm:grid-cols-5">
          {(
            [
              ["exceptions", fmt(d.exceptions)],
              ["opportunities", fmt(d.opportunities)],
              ["per 1,000 lines", d.perKloc.toFixed(2)],
              ["modules covered", fmt(d.modulesCovered)],
              ["allowed exceptions", fmt(d.allowed)],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="flex flex-col gap-0.5">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="text-sm font-semibold tabular">{v}</dd>
            </div>
          ))}
        </dl>
        {findings.length > 0 && (
          <ul className="mt-1 flex flex-wrap gap-2">
            {findings.map((f) => (
              <li key={f.id} className="min-w-0">
                <Link
                  to={findingPath(repo.id, f.slug)}
                  className={cn(
                    "inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1 text-xs hover:bg-muted",
                    FOCUS,
                  )}
                >
                  <span className="font-mono text-muted-foreground">#{f.rank}</span>
                  <span className="max-w-[18rem] truncate">{f.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex flex-col justify-between gap-3 border-t pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-6">
        <div className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-xs text-muted-foreground">Conformance</span>
            <span
              className="font-mono text-3xl font-semibold tabular"
              style={{ color: d.conformance < 0.9 ? STATUS.broken.color : undefined }}
            >
              {pct(d.conformance)}
            </span>
          </div>
          <p className="text-right font-mono text-[11px] text-muted-foreground tabular">
            {fmt(d.exceptions)} of {fmt(d.opportunities)} links break it
          </p>
        </div>
        {values.length > 1 ? (
          <div className="flex w-full max-w-[240px] flex-col gap-1 self-end">
            <Sparkline
              values={values}
              mark={mark}
              width={width}
              height={56}
              area
              color={STATUS[d.status].color}
              domain={[Math.min(0.8, ...values), 1]}
              label={`Conformance of ${d.id} from ${dates[0]} to ${dates.at(-1)}`}
            />
            <div className="relative h-3.5 font-mono text-[10px] text-muted-foreground">
              <span className="absolute left-0">{dates[0]!.slice(0, 7)}</span>
              {markAt !== null && markAt > 0.3 && markAt < 0.7 && (
                <span className="absolute -translate-x-1/2" style={{ left: `${markAt * 100}%` }}>
                  {compareDate.slice(0, 7)}
                </span>
              )}
              <span className="absolute right-0">{dates.at(-1)!.slice(0, 7)}</span>
            </div>
          </div>
        ) : (
          <p className="font-mono text-[11px] text-muted-foreground">
            {values.length === 1 ? `one check only, at ${dates[0]}` : "no stored checks"}
          </p>
        )}
      </div>
    </li>
  );
}

function Written({ repo }: { repo: RepoBundle }) {
  const { shown, all, toggle } = useShowMore(repo.written, WRITTEN_SHOWN);
  if (repo.written.length === 0) return null;
  return (
    <section className="flex flex-col gap-4" aria-labelledby="written">
      <SectionHead
        eyebrow="Not checkable"
        title="Written down, but not something a dependency check can test"
        id="written"
        aside={`${fmt(repo.written.length)} ${repo.written.length === 1 ? "statement" : "statements"}`}
      />
      <ul id="written-list" className="grid gap-3 md:grid-cols-2">
        {shown.map((w) => (
          <WrittenCard key={w.id} repo={repo} w={w} />
        ))}
      </ul>
      <ShowMoreButton
        total={repo.written.length}
        first={WRITTEN_SHOWN}
        all={all}
        onToggle={toggle}
        noun="statements"
        controls="written-list"
      />
    </section>
  );
}

function WrittenCard({ repo, w }: { repo: RepoBundle; w: WrittenDecision }) {
  return (
    <li className="flex min-w-0 flex-col gap-2 rounded-lg border border-dashed p-4">
      <p className="text-sm font-medium text-pretty [overflow-wrap:anywhere]">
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
