// How the rank is computed: the formula with the weights stored with the run, what each letter
// means, and the formula worked through with the stored numbers of the rank-1 finding.
import { Link } from "react-router";
import { ComputedMark } from "../../components/cx/badges";
import { FOCUS, cn } from "../../components/cx/cn";
import { weightOf } from "../../components/cx/finding-fix";
import { SectionHead } from "../../components/cx/primitives";
import { findingPath } from "../../cx/address";
import type { RepoBundle } from "../../cx/types";

/** One decimal, or a dash when the weight is not stored. */
const w = (v: number | null) => (v === null ? "–" : v.toFixed(1));
const n2 = (v: number) => v.toFixed(2);

const TERMS: { k: "S" | "R" | "P" | "A" | "ease"; name: string; means: string }[] = [
  {
    k: "A",
    name: "Authority",
    means: "How firmly the rule is written down. 0.8 for pressure points.",
  },
  { k: "S", name: "Size", means: "How big the problem is, against others of its kind." },
  { k: "R", name: "Reach", means: "How many files a change here can affect." },
  { k: "P", name: "Change pressure", means: "How often the code around it changed in 12 months." },
  {
    k: "ease",
    name: "Ease",
    means: "Cheap fixes first: 1.0 for 1 to 3 places, 0.8 for 4 to 20, 0.6 above.",
  },
];

const term = "rounded-md bg-muted px-1.5 py-0.5";

export function Ranking({ repo }: { repo: RepoBundle }) {
  const ws = weightOf(repo, "S");
  const wr = weightOf(repo, "R");
  const wp = weightOf(repo, "P");
  const top = repo.findings[0];
  const p = top?.priority;
  const impact =
    p && ws !== null && wr !== null && wp !== null ? p.A * (ws * p.S + wr * p.R + wp * p.P) : null;

  return (
    <section className="flex flex-col gap-5" aria-labelledby="ranking">
      <SectionHead title="How the top findings are chosen" id="ranking" aside={<ComputedMark />} />
      <div className="overflow-hidden rounded-lg border bg-card">
        <div className="flex flex-col gap-3 border-b px-6 py-6">
          <p className="font-mono text-xl font-semibold tracking-tight [overflow-wrap:anywhere] md:text-3xl">
            priority = <span className={term}>A</span> × ({w(ws)}·<span className={term}>S</span> +{" "}
            {w(wr)}·<span className={term}>R</span> + {w(wp)}·<span className={term}>P</span>) ×{" "}
            <span className={term}>ease</span>
          </p>
          <p className="text-sm text-muted-foreground">
            Plain arithmetic on stored facts. No AI model changes the order; ties go by finding id.
            The top 10 then holds at most 3 findings of one type and 2 from one module.
          </p>
        </div>
        <dl className="grid grid-cols-1 gap-px bg-border sm:grid-cols-2 lg:grid-cols-5">
          {TERMS.map((t) => (
            <div key={t.k} className="flex flex-col gap-1 bg-card px-5 py-4">
              <dt className="flex items-baseline gap-2">
                <span className="font-mono text-lg font-semibold">{t.k}</span>
                <span className="text-sm font-medium">{t.name}</span>
              </dt>
              <dd className="text-sm leading-snug text-pretty text-muted-foreground">{t.means}</dd>
            </div>
          ))}
        </dl>
        {top && p && impact !== null && (
          <div className="flex flex-col gap-2 border-t bg-background/60 px-6 py-5">
            <p className="text-sm text-muted-foreground">
              Worked through for{" "}
              <Link
                to={findingPath(repo.id, top.slug)}
                className={cn("rounded-sm text-foreground underline underline-offset-2", FOCUS)}
              >
                finding #{top.rank}
              </Link>
              , {top.title}:
            </p>
            <p className="font-mono text-base [overflow-wrap:anywhere] md:text-lg">
              {n2(p.A)} × ({w(ws)}·{n2(p.S)} + {w(wr)}·{n2(p.R)} + {w(wp)}·{n2(p.P)}) × {n2(p.ease)}
              {" = "}
              <span className="rounded-md bg-foreground px-2 py-0.5 font-semibold text-background">
                {n2(p.score)}
              </span>
            </p>
            {Math.abs(impact * p.ease - p.score) > 0.006 && (
              <p className="text-xs text-muted-foreground">
                The stored score is shown; the inputs above are rounded to 2 places.
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
