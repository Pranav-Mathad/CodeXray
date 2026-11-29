// How the rank is computed, with the weights stored with the run.
import { ComputedMark } from "../../components/cx/badges";
import { weightOf } from "../../components/cx/finding-fix";
import { Panel, SectionHead } from "../../components/cx/primitives";
import type { RepoBundle } from "../../cx/types";

/** One decimal, or a dash when the weight is not stored. */
const w = (v: number | null) => (v === null ? "–" : v.toFixed(1));

const LETTERS = [
  ["S", "Size"],
  ["R", "Reach"],
  ["P", "Change pressure"],
  ["A", "Authority"],
  ["ease", "Ease"],
] as const;

export function Ranking({ repo }: { repo: RepoBundle }) {
  return (
    <section className="flex flex-col gap-4" aria-labelledby="ranking">
      <SectionHead title="How the ranking is computed" id="ranking" aside={<ComputedMark />} />
      <Panel className="grid gap-4 p-5 lg:grid-cols-[auto_1fr] lg:items-center lg:gap-10">
        <div className="flex flex-col gap-0.5 font-mono text-sm [overflow-wrap:anywhere]">
          <p>
            impact = A × ({w(weightOf(repo, "S"))}·S + {w(weightOf(repo, "R"))}·R +{" "}
            {w(weightOf(repo, "P"))}·P)
          </p>
          <p>priority = impact × ease, rounded to 2 places</p>
          <p className="text-muted-foreground">order: priority, then finding id</p>
        </div>
        <div className="flex flex-col gap-2 text-xs text-muted-foreground">
          <dl className="flex flex-wrap gap-x-5 gap-y-1">
            {LETTERS.map(([k, label]) => (
              <div key={k} className="flex gap-1.5">
                <dt className="font-mono text-foreground">{k}</dt>
                <dd>{label}</dd>
              </div>
            ))}
          </dl>
          <p className="leading-relaxed">
            The weights are stored with the run; they are a judgement, not a standard. The top 10
            then holds at most 3 findings of one type and 2 from one module.
          </p>
        </div>
      </Panel>
    </section>
  );
}
