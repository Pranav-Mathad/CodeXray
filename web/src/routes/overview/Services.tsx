// The report's verdict: which parts of the code go against a decision and which are at risk,
// named. Each failing part lists its computed facts and then one judgement built on them,
// the AI's where one passed the checks, otherwise the computed sentence.
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";
import { AiBadge, ComputedMark } from "../../components/cx/badges";
import { FOCUS, cn } from "../../components/cx/cn";
import { TREND } from "../../components/cx/finding-row";
import { Prose, SectionHead } from "../../components/cx/primitives";
import { findingPath, mapPath, repoPath } from "../../cx/address";
import { TYPE, VERDICT, fmt } from "../../cx/meta";
import { type Service, servicesOf } from "../../cx/services";
import type { Finding, RepoBundle } from "../../cx/types";

/** How many names the verdict sentence spells out before "and N more". */
const NAMED = 4;

const linkCls = cn(
  "inline-flex items-center gap-1 rounded-sm text-foreground hover:underline",
  FOCUS,
);

const plural = (n: number, word: string) => `${fmt(n)} ${n === 1 ? word : `${word}s`}`;

/** The last part of a node id: a file name, or the symbol after "#". */
function baseName(nodeId: string): string {
  const id = nodeId.replace(/^[A-Z]:/, "");
  return id.includes("#") ? id.slice(id.lastIndexOf("#") + 1) : id.slice(id.lastIndexOf("/") + 1);
}

function factNum(f: Finding, key: string): number | null {
  const v = f.facts.find((x) => x.key === key)?.value;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

const Name = ({ children }: { children: ReactNode }) => (
  <span className="font-mono text-[0.92em] font-semibold text-foreground">{children}</span>
);

/**
 * One finding as a short fact line, worded from its stored facts. Falls back to the stored
 * title when a fact it needs is missing.
 */
function factLine(f: Finding, nameOf: (moduleId: string) => string): ReactNode {
  const other = f.targets.find((t) => t.role === "target")?.module;
  const otherName = other ? nameOf(other) : null;
  const file = f.targets.find((t) => t.role !== "target");
  const n = (key: string) => factNum(f, key);
  switch (f.type) {
    case "cheap_loop": {
      const weak = n("weak_links");
      const strong = n("strong_links");
      if (otherName && weak !== null && strong !== null)
        return (
          <>
            two-way dependency with <Name>{otherName}</Name>: {plural(weak, "link")} back,{" "}
            {fmt(strong)} forward
          </>
        );
      break;
    }
    case "broken_rule": {
      const links = n("violating_links");
      if (otherName && links !== null)
        return (
          <>
            uses <Name>{otherName}</Name> in {plural(links, "place")}, against a decision
          </>
        );
      break;
    }
    case "foundation_on_features": {
      const users = n("user_modules");
      const links = n("feature_links");
      if (otherName && users !== null && links !== null)
        return (
          <>
            used by {plural(users, "module")}, yet uses <Name>{otherName}</Name> through{" "}
            {plural(links, "link")}
          </>
        );
      break;
    }
    case "shaky_foundation": {
      const users = n("direct_users");
      const changes = n("changes_12m");
      if (file && users !== null && changes !== null)
        return (
          <>
            <Name>{baseName(file.nodeId)}</Name> used by {plural(users, "file")}, changed{" "}
            {plural(changes, "time")} in 12 months
          </>
        );
      break;
    }
    case "hidden_partners": {
      const shared = n("shared_commits");
      const [a, b] = f.targets;
      if (a && b && shared !== null)
        return (
          <>
            <Name>{baseName(a.nodeId)}</Name> and <Name>{baseName(b.nodeId)}</Name> change together
            in {plural(shared, "commit")}, with no link in the code
          </>
        );
      break;
    }
    case "overloaded_class": {
      const lines = n("lines");
      const users = n("direct_users");
      if (file && lines !== null && users !== null)
        return (
          <>
            <Name>{baseName(file.nodeId)}</Name> has {plural(lines, "line")} and is used by{" "}
            {plural(users, "file")}
          </>
        );
      break;
    }
    case "large_complex_changed": {
      const branches = n("branches");
      const changes = n("changes_12m");
      if (file && branches !== null && changes !== null)
        return (
          <>
            <Name>{baseName(file.nodeId)}</Name> has {plural(branches, "branch")}, changed{" "}
            {plural(changes, "time")} in 12 months
          </>
        );
      break;
    }
  }
  return f.title;
}

/** The plain words for what is wrong in a service, from its findings' types and trends. */
function keywords(s: Service): string[] {
  const words = [...new Set(s.findings.map((f) => TYPE[f.type].label.toLowerCase()))];
  if (s.findings.some((f) => f.trend.status === "worse")) words.push(TREND.worse.label);
  else if (s.findings.some((f) => f.trend.status === "new_since_2025_03"))
    words.push(TREND.new_since_2025_03.label);
  return words;
}

/** "a", "a and b", "a, b and c", "a, b, c, d and 2 more". */
function names(list: Service[]): ReactNode {
  const shown = list.slice(0, NAMED);
  const rest = list.length - shown.length;
  const items: ReactNode[] = shown.map((s) => (
    <span key={s.module.id} className="text-foreground" title={s.module.path}>
      {s.module.name}
    </span>
  ));
  if (rest > 0) items.push(<Fragment key="more">{rest} more</Fragment>);
  return items.map((item, i) => (
    <Fragment key={i}>
      {item}
      {i < items.length - 2 ? ", " : i === items.length - 2 ? " and " : ""}
    </Fragment>
  ));
}

/** The verdict in one or two sentences, naming the modules. */
function Verdict({ failing, atRisk }: { failing: Service[]; atRisk: Service[] }) {
  if (failing.length === 0 && atRisk.length === 0) return <>No finding was ranked in this run.</>;
  return (
    <>
      {failing.length > 0 && (
        <>
          {names(failing)} {failing.length === 1 ? "goes" : "go"} against the project&rsquo;s
          decisions.{" "}
        </>
      )}
      {atRisk.length > 0 && (
        <>
          {names(atRisk)} {atRisk.length === 1 ? "is" : "are"} at risk.
        </>
      )}
    </>
  );
}

/** A small square marker; vermilion only for code that goes against a decision. */
function Marker({ failing }: { failing: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-2 shrink-0 rounded-[1px]",
        failing ? "bg-accent" : "border border-foreground/60",
      )}
    />
  );
}

/** One failing service: its facts, then one judgement built on them. */
function FailingCard({ repo, s }: { repo: RepoBundle; s: Service }) {
  const nameOf = (id: string) => repo.modules.find((m) => m.id === id)?.name ?? baseName(id);
  const lead = s.lead;
  const j = lead.judgement;
  // The lead finding comes first so the judgement's own facts are always listed.
  const shown = [lead, ...s.findings.filter((f) => f !== lead)].slice(0, 2);
  const facts: ReactNode[] = [
    s.module.linksIn !== null && (
      <>{plural(s.module.linksIn, "incoming link")} from other modules</>
    ),
    ...shown.map((f) => factLine(f, nameOf)),
    s.module.changes12m !== null && <>changed {plural(s.module.changes12m, "time")} in 12 months</>,
  ].filter(Boolean);

  return (
    <li className="grid overflow-hidden rounded-lg border bg-card md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <div className="flex flex-col gap-3 px-5 py-4">
        <div className="flex flex-col gap-0.5">
          <h4 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
            <Marker failing />
            <span className="font-mono text-base [overflow-wrap:anywhere]" title={s.module.path}>
              {s.module.name}
            </span>
          </h4>
          <span className="text-xs text-muted-foreground">{keywords(s).join(" · ")}</span>
        </div>
        <ul className="flex flex-col gap-1 text-sm text-muted-foreground" aria-label="Facts">
          {facts.map((fact, i) => (
            <li key={i} className="flex gap-2 [overflow-wrap:anywhere]">
              <span aria-hidden className="text-foreground/50">
                →
              </span>
              <span>{fact}</span>
            </li>
          ))}
        </ul>
        <p className="mt-auto flex items-center gap-1.5 text-[11px] text-muted-foreground">
          {plural(facts.length, "fact")} from static analysis <ComputedMark />
        </p>
      </div>

      <div className="flex flex-col gap-2 border-t bg-background/60 px-5 py-4 md:border-t-0 md:border-l">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-medium">Judgement</span>
          {j ? (
            <>
              <span className="rounded-sm bg-ink px-1.5 py-0.5 font-mono text-[10px] text-ink-foreground">
                {VERDICT[j.verdict]}
              </span>
              <AiBadge />
              <span className="text-muted-foreground">
                built on the facts of finding #{lead.rank}
              </span>
            </>
          ) : (
            <>
              <ComputedMark />
              <span className="text-muted-foreground">no AI judgement passed the checks</span>
            </>
          )}
        </div>
        <Prose text={j ? j.claim : lead.summary} className="text-sm [overflow-wrap:anywhere]" />
        {j?.firstCite && (
          <p className="font-mono text-[11px] text-muted-foreground [overflow-wrap:anywhere]">
            {j.firstCite.path},{" "}
            {j.firstCite.endLine === j.firstCite.startLine
              ? `line ${j.firstCite.startLine}`
              : `lines ${j.firstCite.startLine}–${j.firstCite.endLine}`}
          </p>
        )}
        <div className="mt-auto flex flex-wrap gap-x-4 gap-y-1 pt-1 text-sm">
          <Link to={findingPath(repo.id, lead.slug)} className={linkCls}>
            Finding #{lead.rank} <ArrowRight className="size-3.5" aria-hidden />
          </Link>
          <Link to={mapPath(repo.id, { finding: lead.slug })} className={linkCls}>
            On the map <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </div>
      </div>
    </li>
  );
}

/** One service at risk as a single line: its name, what is wrong, and its first finding. */
function RiskRow({ repo, s }: { repo: RepoBundle; s: Service }) {
  const first = s.findings[0]!;
  return (
    <li>
      <Link
        to={findingPath(repo.id, first.slug)}
        className={cn(
          "group flex flex-wrap items-baseline gap-x-4 gap-y-0.5 px-4 py-3 transition-colors hover:bg-card",
          FOCUS,
        )}
        aria-label={`${s.module.name}: ${keywords(s).join(", ")}. Open finding ${first.rank}`}
      >
        <span className="flex min-w-0 items-center gap-2 sm:w-56 sm:shrink-0">
          <Marker failing={false} />
          <span className="truncate font-mono text-sm font-semibold" title={s.module.path}>
            {s.module.name}
          </span>
        </span>
        <span className="order-last w-full text-sm text-muted-foreground sm:order-none sm:w-auto sm:flex-1">
          {keywords(s).join(" · ")}
        </span>
        <span className="ml-auto flex items-center gap-1 font-mono text-xs text-muted-foreground group-hover:text-foreground sm:ml-0">
          #{first.rank}
          <ArrowUpRight className="size-3.5" aria-hidden />
        </span>
      </Link>
    </li>
  );
}

export function ServiceReport({ repo }: { repo: RepoBundle }) {
  const services = servicesOf(repo);
  const failing = services.filter((s) => s.state === "failing");
  const atRisk = services.filter((s) => s.state === "at_risk");
  const total = repo.findings.length + repo.supporting.length;

  return (
    <section className="flex min-w-0 flex-col gap-8" aria-labelledby="verdict">
      <div className="flex flex-col gap-4">
        <SectionHead
          title="Verdict"
          id="verdict"
          aside={
            total > 0 && (
              <Link to={repoPath(repo.id, "findings")} className={linkCls}>
                All {fmt(total)} {total === 1 ? "finding" : "findings"}{" "}
                <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            )
          }
        />
        <p className="max-w-3xl text-2xl leading-snug font-semibold tracking-tight text-balance text-muted-foreground">
          <Verdict failing={failing} atRisk={atRisk} />
        </p>
        {services.length > 0 && (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            From the {plural(repo.findings.length, "finding")} ranked first, grouped by the module
            whose code makes each one. <ComputedMark />
          </p>
        )}
      </div>

      {failing.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="failing">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h3 id="failing" className="flex items-center gap-2 font-semibold">
              <Marker failing /> Failing
            </h3>
            <p className="text-xs text-muted-foreground">Code here goes against a decision.</p>
          </div>
          <ul className="flex flex-col gap-4">
            {failing.map((s) => (
              <FailingCard key={s.module.id} repo={repo} s={s} />
            ))}
          </ul>
        </section>
      )}

      {atRisk.length > 0 && (
        <section className="flex flex-col gap-2" aria-labelledby="at-risk">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b pb-2">
            <h3 id="at-risk" className="flex items-center gap-2 font-semibold">
              <Marker failing={false} /> At risk
            </h3>
            <p className="text-xs text-muted-foreground">
              No decision broken here, but much code rests on it or it changes often.
            </p>
          </div>
          <ul className="-mx-4 divide-y">
            {atRisk.map((s) => (
              <RiskRow key={s.module.id} repo={repo} s={s} />
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
