// The judgement of a finding page: job B's reading of the code when one passed every check
// (spec.md §8.4), otherwise the computed summary (§8.7). Then why the finding type matters,
// the proposed fix once, and what the stored simulation can be said to show (§8.5).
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
import { ACTION, NO_FIX_TEXT, SIMULATION, STATUS, TYPE, VERDICT, fmt } from "../../cx/meta";
import type { Finding, RepoBundle } from "../../cx/types";

const GOOD = STATUS.holding.color;

const headCls = "font-mono text-[11px] tracking-[0.14em] text-muted-foreground uppercase";

/**
 * The computed summary without the template's fix sentence when the fix is shown on its own
 * below it, so the same sentence is not printed twice. The stored text is otherwise unchanged.
 */
export function summaryWithoutFix(f: Finding): string {
  const fix = fixOf(f);
  if (!fix || fix.source !== "computed" || !f.summary.includes(fix.text)) return f.summary;
  return f.summary.replace(fix.text, "").trim();
}

export function Reading({ repo, f }: { repo: RepoBundle; f: Finding }) {
  const j = f.judgement;
  const fix = fixOf(f);
  const summary = summaryWithoutFix(f);
  return (
    <section className="flex flex-col gap-3" aria-labelledby="judgement">
      <h3 id="judgement" className="text-lg font-semibold tracking-tight">
        Judgement
      </h3>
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
            <div className="flex flex-col gap-2 px-5 pt-5">
              <Prose text={j.claim} className="text-[17px] [overflow-wrap:anywhere]" />
              <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
                <AiBadge className="mt-px shrink-0" />
                <span>
                  Written by {j.model ?? "an AI model"} from the cited lines, with every number and
                  name checked against the facts and the code.
                </span>
              </p>
            </div>
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 border-b px-5 py-3">
              <span id="reading-title" className={headCls}>
                Computed summary
              </span>
              <ComputedMark />
            </div>
            <div className="flex flex-col gap-2 px-5 pt-5">
              {summary && <Prose text={summary} className="[overflow-wrap:anywhere]" />}
              <p className="text-[11px] text-muted-foreground">
                No AI reading is shown for this finding, so this text is built from the stored facts
                by fixed rules.
              </p>
            </div>
          </>
        )}
        <div className="flex flex-col gap-5 p-5">
          <div className="flex flex-col gap-1.5">
            <p className="flex items-center gap-2">
              <span className={headCls}>Why it matters</span>
              <ComputedMark />
            </p>
            <p className="text-sm leading-relaxed text-pretty">{TYPE[f.type].why}</p>
          </div>
          {fix ? (
            <FixBlock
              repo={repo}
              fix={fix}
              symbol={j?.symbol ?? null}
              from={j?.from ?? null}
              to={j?.to ?? null}
            />
          ) : (
            <NoFix note={j && j.fixText.trim() ? j.fixText : null} />
          )}
        </div>
        <SimulationStrip repo={repo} f={f} />
      </Panel>
    </section>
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
          <span className="inline-flex min-w-0 flex-wrap items-center gap-1 font-mono text-muted-foreground [overflow-wrap:anywhere]">
            {moduleLabel(repo, from)} <ArrowRight className="size-3" aria-hidden />{" "}
            {moduleLabel(repo, to)}
          </span>
        )}
        {fix.source === "ai" ? <AiBadge /> : <ComputedMark />}
      </div>
      <Prose text={fix.text} className="text-sm [overflow-wrap:anywhere]" />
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
  "inline-flex items-center gap-1.5 rounded-md border bg-card px-3 py-1.5 text-sm font-medium hover:border-foreground/30",
  FOCUS,
);

function SimulationStrip({ repo, f }: { repo: RepoBundle; f: Finding }) {
  const fix = fixOf(f);
  const sim = f.simulation;
  const kind = sim?.kind ?? "not-simulated";
  const shown =
    fix !== null && sim !== null && kind !== "not-simulated" && kind !== "nothing-changed";
  const showLine = fix === null || kind !== "not-simulated";
  const mapBase = repoPath(repo.id, "map");

  return (
    <div className="border-t">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
        {showLine && (
          <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
            <span className={headCls}>Simulation</span>
            <span className={cn(!shown && "text-muted-foreground")}>
              {fix ? SIMULATION[kind].long : NO_FIX_TEXT}
            </span>
            <ComputedMark />
          </p>
        )}
        {/* ml-auto keeps the buttons on the right when the line is hidden */}
        <div className={cn("flex flex-wrap items-center gap-2", !showLine && "ml-auto")}>
          <Link
            to={`${mapBase}?finding=${encodeURIComponent(f.slug)}`}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md border border-ink bg-ink px-3 py-1.5 text-sm font-medium text-ink-foreground hover:opacity-90",
              FOCUS,
            )}
          >
            <MapIcon className="size-4" aria-hidden /> Show on map
          </Link>
          {hasSimulatedFix(f) && (
            <Link to={`${mapBase}?fix=${encodeURIComponent(f.slug)}`} className={linkBtn}>
              <Wand2 className="size-4" aria-hidden /> Try the fix
            </Link>
          )}
        </div>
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
