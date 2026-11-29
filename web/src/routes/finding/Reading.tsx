// The text panel of a finding page: job B's reading of the code when one passed every check
// (spec.md §8.4), otherwise the computed summary and the template's fix (§8.7). Below it,
// what the stored simulation can be said to show (§8.5).
import { ArrowRight, Check, Map as MapIcon, TriangleAlert, Wand2 } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { AiBadge, ComputedMark, NotMeasured } from "../../components/cx/badges";
import { FOCUS, cn } from "../../components/cx/cn";
import { LegitimateBadge } from "../../components/cx/finding-list-row";
import {
  type ProposedFix,
  fixOf,
  hasSimulatedFix,
  moduleLabel,
} from "../../components/cx/finding-fix";
import { Chip, Panel, Prose } from "../../components/cx/primitives";
import { repoPath } from "../../cx/address";
import { ACTION, NO_FIX_TEXT, SIMULATION, STATUS, VERDICT, fmt } from "../../cx/meta";
import type { Finding, RepoBundle } from "../../cx/types";

const GOOD = STATUS.holding.color;

const headCls = "font-mono text-[11px] tracking-[0.14em] text-muted-foreground uppercase";

export function Reading({ repo, f }: { repo: RepoBundle; f: Finding }) {
  const j = f.judgement;
  const fix = fixOf(f);
  return (
    <Panel className="overflow-hidden" labelledBy="reading-title">
      {j ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <span id="reading-title" className={headCls}>
                Reading of the code
              </span>
              {j.verdict === "legitimate_wiring" ? (
                <LegitimateBadge />
              ) : (
                <Chip tone={j.verdict === "insufficient_evidence" ? "default" : "ink"}>
                  {VERDICT[j.verdict]}
                </Chip>
              )}
              <Chip>confidence {j.confidence}</Chip>
              <AiBadge />
            </div>
            <span className="inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
              <Check className="size-3.5" style={{ color: GOOD }} aria-hidden />
              {j.votes && <>{j.votes} votes · </>}
              {j.citationsChecked} of {j.citations} citations checked
            </span>
          </div>
          <div className="flex flex-col gap-5 p-5">
            <div className="flex items-start gap-2">
              <Prose text={j.claim} className="text-[17px]" />
            </div>
            <p className="-mt-3 flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <AiBadge /> Written by {j.model ?? "an AI model"} from the cited lines; every number
              and name in it was checked against the facts and the code.
            </p>
            {fix ? (
              <FixBlock repo={repo} fix={fix} symbol={j.symbol} from={j.from} to={j.to} />
            ) : (
              <NoFix note={j.fixText.trim() ? j.fixText : null} />
            )}
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3">
            <div className="flex items-center gap-2">
              <span id="reading-title" className={headCls}>
                Computed summary
              </span>
              <ComputedMark />
            </div>
            <span className="font-mono text-[11px] text-muted-foreground">no AI reading</span>
          </div>
          <div className="flex flex-col gap-4 p-5">
            <p className="text-sm leading-relaxed text-muted-foreground">
              The summary above is the fixed sentence for this finding type, filled in with the
              stored facts. This finding has no AI reading that passed every check: the model does
              not read pressure points or supporting detail, and a reading that fails a check is not
              shown. Every sentence on this page is computed.
            </p>
            {fix ? <FixBlock repo={repo} fix={fix} /> : <NoFix note={null} />}
          </div>
        </>
      )}
      <SimulationStrip repo={repo} f={f} />
    </Panel>
  );
}

function FixBlock({
  repo,
  fix,
  symbol = null,
  from = null,
  to = null,
}: {
  repo: RepoBundle;
  fix: ProposedFix;
  symbol?: string | null;
  from?: string | null;
  to?: string | null;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-md border-l-2 border-primary bg-primary/5 p-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-semibold text-primary">Proposed fix · {ACTION[fix.action]}</span>
        {symbol && <Chip tone="grain">{symbol}</Chip>}
        {from && to && (
          <span className="inline-flex items-center gap-1 font-mono text-muted-foreground">
            {moduleLabel(repo, from)} <ArrowRight className="size-3" aria-hidden />{" "}
            {moduleLabel(repo, to)}
          </span>
        )}
        {fix.source === "ai" ? <AiBadge /> : <ComputedMark />}
      </div>
      <Prose text={fix.text} className="text-sm" />
    </div>
  );
}

function NoFix({ note }: { note: string | null }) {
  return (
    <div className="flex flex-col gap-2 rounded-md border-l-2 border-border bg-muted/50 p-4">
      <p className="text-sm font-medium">{NO_FIX_TEXT}</p>
      {note && (
        <div className="flex items-start gap-2 text-sm text-muted-foreground">
          <AiBadge className="mt-1 shrink-0" />
          <Prose text={note} />
        </div>
      )}
    </div>
  );
}

const linkBtn = cn(
  "inline-flex items-center gap-1.5 rounded-md border bg-card px-2.5 py-1 text-xs font-medium hover:border-foreground/30",
  FOCUS,
);

function SimulationStrip({ repo, f }: { repo: RepoBundle; f: Finding }) {
  const fix = fixOf(f);
  const sim = f.simulation;
  const kind = sim?.kind ?? "not-simulated";
  const shown =
    fix !== null && sim !== null && kind !== "not-simulated" && kind !== "nothing-changed";
  const mapBase = repoPath(repo.id, "map");
  const links = (
    <div className="flex flex-wrap items-center gap-2">
      <Link to={`${mapBase}?finding=${encodeURIComponent(f.slug)}`} className={linkBtn}>
        <MapIcon className="size-3.5" aria-hidden /> Show on map
      </Link>
      {hasSimulatedFix(f) && (
        <Link to={`${mapBase}?fix=${encodeURIComponent(f.slug)}`} className={linkBtn}>
          <Wand2 className="size-3.5" aria-hidden /> Try the fix
        </Link>
      )}
    </div>
  );

  return (
    <div className="border-t">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
        <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
          <span className={headCls}>Simulation</span>
          <span className={cn(!shown && "text-muted-foreground")}>
            {fix ? SIMULATION[kind].long : NO_FIX_TEXT}
          </span>
          <ComputedMark />
        </p>
        {links}
      </div>
      {shown && sim && (
        <dl className="grid grid-cols-2 gap-px border-t bg-border font-mono sm:grid-cols-4">
          <Cell
            k="module loops"
            good={
              sim.loopsBefore !== null &&
              sim.loopsAfter !== null &&
              sim.loopsAfter < sim.loopsBefore
            }
          >
            {sim.loopsBefore === null || sim.loopsAfter === null ? (
              <NotMeasured />
            ) : (
              `${fmt(sim.loopsBefore)} → ${fmt(sim.loopsAfter)}`
            )}
          </Cell>
          <Cell k="links removed" good={sim.linksRemoved > 0}>
            {fmt(sim.linksRemoved)}
          </Cell>
          <Cell k="links added">{fmt(sim.linksAdded)}</Cell>
          <Cell k="target link gone" good={sim.targetLinkRemoved}>
            {sim.targetLinkRemoved ? "yes" : "no"}
          </Cell>
        </dl>
      )}
      {shown && sim && sim.newExceptions.length > 0 && (
        <p className="flex items-start gap-2 border-t bg-accent/5 px-5 py-3 text-xs text-accent">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          This fix would create new exceptions: {sim.newExceptions.join(", ")}
        </p>
      )}
    </div>
  );
}

function Cell({ k, good = false, children }: { k: string; good?: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 bg-card px-5 py-3">
      <dt className="text-[11px] text-muted-foreground">{k}</dt>
      <dd className="text-lg font-semibold tabular" style={good ? { color: GOOD } : undefined}>
        {children}
      </dd>
    </div>
  );
}
