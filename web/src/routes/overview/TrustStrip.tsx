import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { ComputedMark, NotMeasured } from "../../components/cx/badges";
import { FOCUS, cn } from "../../components/cx/cn";
import { repoPath } from "../../cx/address";
import { fmt } from "../../cx/meta";
import type { RepoBundle } from "../../cx/types";

/** Cost in US dollars, written as the Trust screen writes it. */
const usd = (n: number) => `$${n.toFixed(3)}`;

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-[10px] tracking-[0.12em] text-muted-foreground uppercase">{label}</dt>
      <dd className="text-xs leading-relaxed text-foreground [overflow-wrap:anywhere]">
        {children}
      </dd>
    </div>
  );
}

/** A slim row of stored facts the report rests on, with a link to the Trust screen. */
export function TrustStrip({ repo }: { repo: RepoBundle }) {
  const rerun = repo.stability.find((s) => s.test === "identical_rerun") ?? null;
  const files = repo.coverage.reduce((s, c) => s + c.files, 0);
  const unread = repo.coverage.reduce((s, c) => s + c.unread, 0);
  const calls = repo.usage.reduce((s, u) => s + u.calls, 0);
  const cost = repo.usage.reduce((s, u) => s + u.cost, 0);
  const limits = repo.blindSpots.length;
  const muted = "text-muted-foreground";

  return (
    <section
      aria-label="What this report rests on"
      className="flex flex-col gap-3 border-y py-3 font-mono lg:flex-row lg:items-center lg:gap-8"
    >
      <p className="flex shrink-0 items-center gap-2 text-[11px] text-muted-foreground">
        What this report rests on <ComputedMark />
      </p>
      <dl className="grid flex-1 grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-4">
        <Fact label="Re-run">
          {rerun === null ? (
            <NotMeasured />
          ) : (
            <>
              top 10: <span className="tabular">{Math.round(rerun.top10 * 10)} of 10</span>{" "}
              <span className={muted}>unchanged on an identical re-run</span>
            </>
          )}
        </Fact>
        <Fact label="Files read">
          {repo.coverage.length === 0 ? (
            <NotMeasured />
          ) : (
            <>
              <span className="tabular">{fmt(files)}</span>{" "}
              <span className={muted}>· {fmt(unread)} with unread parts</span>
            </>
          )}
        </Fact>
        <Fact label="AI use">
          {repo.usage.length === 0 ? (
            <span className={muted}>no AI call logged · ranking uses no AI model</span>
          ) : (
            <>
              <span className="tabular">
                {fmt(calls)} {calls === 1 ? "call" : "calls"} · {usd(cost)}
              </span>{" "}
              <span className={muted}>· ranking uses no AI model</span>
            </>
          )}
        </Fact>
        <Fact label="Limits">
          <span className="tabular">{fmt(limits)}</span>{" "}
          <span className={muted}>{limits === 1 ? "limit" : "limits"} stated</span>
        </Fact>
      </dl>
      <Link
        to={repoPath(repo.id, "trust")}
        className={cn(
          "inline-flex shrink-0 items-center gap-1 self-start rounded-sm text-xs text-foreground hover:underline lg:self-center",
          FOCUS,
        )}
      >
        Trust <ArrowRight className="size-3.5" aria-hidden />
      </Link>
    </section>
  );
}
