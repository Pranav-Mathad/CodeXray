import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { ComputedMark } from "../../components/cx/badges";
import { FOCUS, cn } from "../../components/cx/cn";
import { SectionHead } from "../../components/cx/primitives";
import { repoPath } from "../../cx/address";
import { fmt } from "../../cx/meta";
import type { RepoBundle } from "../../cx/types";

/** The stored re-run tests, in the order a reader can follow them. */
const TESTS: { test: string; label: string }[] = [
  { test: "identical_rerun", label: "Run again, same input" },
  { test: "fresh_ai_run", label: "Run again with fresh AI text" },
  { test: "commits_removed_5pct", label: "5% of commits left out" },
  { test: "weights_changed_20pct", label: "Ranking weights moved by 20%" },
  { test: "end_date_minus_1_month", label: "Snapshot one month earlier" },
];

function Block({
  title,
  lead,
  children,
}: {
  title: string;
  lead: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-3 bg-card p-5">
      <p className="text-sm text-muted-foreground">{title}</p>
      <p className="text-lg leading-snug font-semibold text-pretty">{lead}</p>
      {children}
    </div>
  );
}

/** Robustness and efficiency, the two judging points a reader cannot see in the findings. */
export function TrustStrip({ repo }: { repo: RepoBundle }) {
  const byTest = new Map(repo.stability.map((s) => [s.test, s]));
  const tests = TESTS.flatMap((t) => {
    const s = byTest.get(t.test);
    return s ? [{ ...t, kept: Math.round(s.top10 * 10) }] : [];
  });
  const rerun = byTest.get("identical_rerun");
  const files = repo.coverage.reduce((s, c) => s + c.files, 0);
  const unread = repo.coverage.reduce((s, c) => s + c.unread, 0);
  const calls = repo.usage.reduce((s, u) => s + u.calls, 0);
  const cost = repo.usage.reduce((s, u) => s + u.cost, 0);
  const limits = repo.blindSpots.length;

  return (
    <section className="flex flex-col gap-4" aria-labelledby="trust">
      <SectionHead
        title="Can you rely on this report?"
        id="trust"
        aside={
          <Link
            to={repoPath(repo.id, "trust")}
            className={cn(
              "inline-flex items-center gap-1 rounded-sm text-foreground hover:underline",
              FOCUS,
            )}
          >
            How it works <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        }
      />
      <div className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border bg-border md:grid-cols-2">
        <Block
          title="Robustness"
          lead={
            rerun ? (
              <>
                Run twice, the top 10 stays the same:{" "}
                <span className="font-mono tabular">{Math.round(rerun.top10 * 10)} of 10</span>.
              </>
            ) : (
              "No re-run was stored for this report."
            )
          }
        >
          {tests.length > 1 && (
            <ul className="flex flex-col gap-1.5 text-sm">
              {tests.map((t) => (
                <li key={t.test} className="flex items-center gap-3">
                  <span className="min-w-0 flex-1 text-muted-foreground">{t.label}</span>
                  <span className="flex gap-0.5" aria-hidden>
                    {Array.from({ length: 10 }, (_, i) => (
                      <span
                        key={i}
                        className={cn(
                          "h-3 w-1.5 rounded-[1px]",
                          i < t.kept ? "bg-foreground" : "bg-muted",
                        )}
                      />
                    ))}
                  </span>
                  <span className="w-16 text-right font-mono text-xs whitespace-nowrap tabular">{t.kept} of 10</span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">
            How many of the top 10 findings stay in the top 10 under each change.{" "}
            <ComputedMark className="align-middle" />
          </p>
        </Block>
        <Block
          title="Efficiency"
          lead={<>Finding, counting and ranking use no AI model. AI only reads and writes text.</>}
        >
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
            <div>
              <dt className="text-muted-foreground">AI calls for this report</dt>
              <dd className="font-mono text-lg font-semibold tabular">
                {repo.usage.length === 0 ? "none" : fmt(calls)}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Total AI cost</dt>
              <dd className="font-mono text-lg font-semibold tabular">${cost.toFixed(2)}</dd>
            </div>
            {repo.coverage.length > 0 && (
              <div>
                <dt className="text-muted-foreground">Files read</dt>
                <dd className="font-mono text-lg font-semibold tabular">{fmt(files)}</dd>
                <dd className="text-xs text-muted-foreground">{fmt(unread)} with unread parts</dd>
              </div>
            )}
            <div>
              <dt className="text-muted-foreground">Limits stated openly</dt>
              <dd className="font-mono text-lg font-semibold tabular">{fmt(limits)}</dd>
            </div>
          </dl>
        </Block>
      </div>
    </section>
  );
}
