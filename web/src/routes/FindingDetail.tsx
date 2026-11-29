import { ArrowLeft } from "lucide-react";
import { Link, useParams } from "react-router";
import { EvidencePane } from "../components/cx/code-block";
import { allFindings } from "../components/cx/finding-fix";
import { ComputedMark } from "../components/cx/badges";
import { FOCUS, cn } from "../components/cx/cn";
import { Chip, Eyebrow, Prose } from "../components/cx/primitives";
import { useTitle } from "../components/cx/use-page";
import { findingPath, repoPath } from "../cx/address";
import { TYPE, fmt } from "../cx/meta";
import type { Finding, RepoBundle } from "../cx/types";
import { ShowMoreButton, useShowMore } from "./decisions/show-more";
import { Reading } from "./finding/Reading";
import { CloseupPanel, DecisionCard, FactsPanel, PriorityPanel, TrendPanel } from "./finding/Rail";
import { NotFound } from "./NotFound";
import { useRepo } from "./RepoLayout";

/** One finding of one repository, found by its slug among the top 10 and the rest. */
export function FindingDetail() {
  const repo = useRepo();
  const slug = useParams().slug ?? "";
  const finding =
    repo.findings.find((f) => f.slug === slug) ?? repo.supporting.find((f) => f.slug === slug);
  if (!finding) return <NotFound inRepo what={`${repo.name} has no finding "${slug}".`} />;
  return <FindingPage key={finding.id} repo={repo} f={finding} />;
}

const navCls = cn("rounded-md border px-2 py-1 hover:bg-muted", FOCUS);

function FindingPage({ repo, f }: { repo: RepoBundle; f: Finding }) {
  useTitle(`Finding ${f.rank} · ${repo.name}`);
  const all = allFindings(repo);
  const pos = all.indexOf(f);
  const prev = pos > 0 ? all[pos - 1] : null;
  const next = pos >= 0 && pos < all.length - 1 ? all[pos + 1] : null;
  const decision = f.decisionId ? repo.decisions.find((d) => d.id === f.decisionId) : undefined;
  const byId = new Map(all.map((x) => [x.id, x]));
  const related = f.related.map((id) => byId.get(id)).filter((x): x is Finding => Boolean(x));
  const inTop = repo.findings.includes(f);

  return (
    <article className="flex flex-col gap-10">
      <nav
        className="flex items-center justify-between gap-4 text-sm"
        aria-label="Finding navigation"
      >
        <Link
          to={repoPath(repo.id, "findings")}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-sm text-muted-foreground hover:text-foreground",
            FOCUS,
          )}
        >
          <ArrowLeft className="size-4" aria-hidden /> All findings
        </Link>
        <div className="flex items-center gap-1 font-mono text-xs">
          {prev && (
            <Link
              to={findingPath(repo.id, prev.slug)}
              className={navCls}
              aria-label={`Previous: finding ${prev.rank}, ${prev.title}`}
            >
              ← #{prev.rank}
            </Link>
          )}
          {next && (
            <Link
              to={findingPath(repo.id, next.slug)}
              className={navCls}
              aria-label={`Next: finding ${next.rank}, ${next.title}`}
            >
              #{next.rank} →
            </Link>
          )}
        </div>
      </nav>

      <header className="cx-rise grid gap-6 lg:grid-cols-[auto_1fr] lg:gap-10">
        <div
          className="font-mono text-7xl leading-none font-semibold tracking-tighter text-foreground/15 tabular lg:text-8xl"
          aria-hidden
        >
          {String(f.rank).padStart(2, "0")}
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <Eyebrow className="text-foreground">{TYPE[f.type].label}</Eyebrow>
            <span className="text-muted-foreground" aria-hidden>
              ·
            </span>
            <Eyebrow>{TYPE[f.type].group}</Eyebrow>
            <Chip tone="ink">
              rank {f.rank} of {all.length}
            </Chip>
            {!inTop && <Chip>below the top {repo.findings.length}</Chip>}
          </div>
          <h2 className="max-w-4xl text-3xl leading-tight font-semibold tracking-tight text-balance [overflow-wrap:anywhere] md:text-4xl">
            {f.title}
          </h2>
          <div className="flex max-w-3xl flex-col gap-1.5">
            <Prose text={f.summary} className="text-muted-foreground [overflow-wrap:anywhere]" />
            <ComputedMark className="self-start" />
          </div>
          <section className="flex max-w-3xl flex-col gap-1.5" aria-labelledby="why-it-matters">
            <p className="flex items-center gap-2">
              <span
                id="why-it-matters"
                className="font-mono text-[11px] tracking-[0.14em] text-muted-foreground uppercase"
              >
                Why it matters
              </span>
              <ComputedMark />
            </p>
            <p className="text-sm leading-relaxed text-pretty">{TYPE[f.type].why}</p>
          </section>
        </div>
      </header>

      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-8">
          <Reading repo={repo} f={f} />
          <EvidencePane repo={repo} evidence={f.evidence} />

          {f.caveats.length > 0 && (
            <section className="flex flex-col gap-3" aria-labelledby="caveats">
              <h3 id="caveats" className="text-lg font-semibold tracking-tight">
                Caveats
              </h3>
              <ul className="flex flex-col gap-2">
                {f.caveats.map((c) => (
                  <li
                    key={c}
                    className="flex gap-2.5 text-sm leading-relaxed text-muted-foreground"
                  >
                    <span
                      className="mt-2 size-1 shrink-0 rounded-full bg-muted-foreground"
                      aria-hidden
                    />
                    <Prose text={c} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {related.length > 0 && <Related repo={repo} related={related} />}
        </div>

        <aside className="flex min-w-0 flex-col gap-5">
          <CloseupPanel repo={repo} f={f} />
          <PriorityPanel repo={repo} f={f} />
          <TrendPanel repo={repo} f={f} />
          <FactsPanel f={f} />
          {decision && <DecisionCard repo={repo} decision={decision} />}
        </aside>
      </div>
    </article>
  );
}

/** Related findings shown before "Show all". */
const RELATED_SHOWN = 6;

function Related({ repo, related }: { repo: RepoBundle; related: Finding[] }) {
  const { shown, all, toggle } = useShowMore(related, RELATED_SHOWN);
  return (
    <section className="flex flex-col gap-3" aria-labelledby="related">
      <h3 id="related" className="text-lg font-semibold tracking-tight">
        Related findings
      </h3>
      <p className="-mt-1 text-xs text-muted-foreground">
        {related.length === 1
          ? "One finding shares a target with this one."
          : `${fmt(related.length)} findings share a target with this one.`}
      </p>
      <ul id="related-list" className="-mx-2 flex flex-col">
        {shown.map((r) => (
          <li key={r.id}>
            <Link
              to={findingPath(repo.id, r.slug)}
              className={cn(
                "grid grid-cols-[3rem_1fr] items-baseline gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-card",
                FOCUS,
              )}
            >
              <span className="font-mono text-xs text-muted-foreground tabular">#{r.rank}</span>
              <span className="min-w-0 text-pretty [overflow-wrap:anywhere]">
                <span className="font-mono text-[11px] tracking-wide text-muted-foreground uppercase">
                  {TYPE[r.type].label}
                </span>{" "}
                {r.title}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <ShowMoreButton
        total={related.length}
        first={RELATED_SHOWN}
        all={all}
        onToggle={toggle}
        noun="related findings"
        controls="related-list"
      />
    </section>
  );
}
