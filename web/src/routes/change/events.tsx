// Structural events between the two compared dates (spec.md §12.3), grouped by kind. Each
// carries its label, the basis for it and the evidence records behind it.
import { AiBadge, ComputedMark } from "../../components/cx/badges";
import { cn } from "../../components/cx/cn";
import { Chip, SectionHead } from "../../components/cx/primitives";
import { fmt } from "../../cx/meta";
import type { RepoBundle, StructuralEvent } from "../../cx/types";
import { ShowMoreButton, useShowMore } from "../decisions/show-more";
import { EvidenceList } from "./evidence";

export const LABEL: Record<StructuralEvent["label"], string> = {
  planned: "planned",
  no_stated_intent: "unexplained",
};

export const BASIS: Record<NonNullable<StructuralEvent["basis"]>, string> = {
  same_code_old_layout: "same code, old layout",
  restructuring_commit: "restructuring commit",
  decision_document: "decision document",
  pr_goal: "pull request goal",
};

const GROUPS: { kind: StructuralEvent["kind"]; title: string; noun: string }[] = [
  { kind: "restructuring", title: "Restructurings", noun: "restructurings" },
  { kind: "module_added", title: "Modules added", noun: "modules added" },
  { kind: "module_removed", title: "Modules removed", noun: "modules removed" },
  { kind: "link_added", title: "Links added between modules", noun: "links added" },
  { kind: "link_removed", title: "Links removed between modules", noun: "links removed" },
];

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Events shown per group before "Show all". */
const FIRST = 5;

export function LabelChip({ label }: { label: StructuralEvent["label"] }) {
  return <Chip tone={label === "planned" ? "grain" : "default"}>{LABEL[label]}</Chip>;
}

function Dot({ label }: { label: StructuralEvent["label"] }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-2.5 shrink-0 rounded-full",
        label === "planned" ? "bg-primary" : "border-2 border-muted-foreground bg-background",
      )}
    />
  );
}

export function labelCounts(events: StructuralEvent[]) {
  const planned = events.filter((e) => e.label === "planned").length;
  return { planned, none: events.length - planned };
}

function EventItem({ repo, e }: { repo: RepoBundle; e: StructuralEvent }) {
  return (
    <li className="relative flex flex-col gap-2">
      <span className="absolute top-1 -left-[29px] flex ring-4 ring-background" aria-hidden>
        <Dot label={e.label} />
      </span>
      <div className="flex flex-wrap items-center gap-2">
        {e.fromDate && e.date && (
          <span className="font-mono text-xs text-muted-foreground tabular">
            {e.fromDate} → {e.date}
          </span>
        )}
        <LabelChip label={e.label} />
        <span className="font-mono text-xs text-muted-foreground">
          {e.basis ? `basis: ${BASIS[e.basis]}` : "no basis found"}
        </span>
        {e.source === "ai" ? <AiBadge /> : <ComputedMark />}
      </div>
      <p className="max-w-4xl text-sm leading-relaxed text-pretty [overflow-wrap:anywhere]">
        {e.title}
      </p>
      <EvidenceList repo={repo} evidence={e.evidence} />
    </li>
  );
}

function Group({
  repo,
  title,
  noun,
  kind,
  events,
}: {
  repo: RepoBundle;
  title: string;
  noun: string;
  kind: StructuralEvent["kind"];
  events: StructuralEvent[];
}) {
  const first = FIRST;
  const { shown, all, toggle } = useShowMore(events, first);
  const c = labelCounts(events);
  const id = `events-${kind}`;
  return (
    <section className="flex flex-col gap-4" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-semibold">{title}</span>
        <span className="font-mono text-xs text-muted-foreground tabular">
          {fmt(events.length)} · {fmt(c.planned)} planned · {fmt(c.none)} unexplained
        </span>
      </h3>
      <ol id={id} className="relative ml-1 flex flex-col gap-6 border-l pl-6">
        {shown.map((e) => (
          <EventItem key={e.id} repo={repo} e={e} />
        ))}
      </ol>
      <ShowMoreButton
        total={events.length}
        first={first}
        all={all}
        onToggle={toggle}
        noun={noun}
        controls={id}
        className="ml-7"
      />
    </section>
  );
}

export function StructuralEvents({ repo }: { repo: RepoBundle }) {
  const c = labelCounts(repo.events);
  // Restructurings by interval, the rest in stored order.
  const byKind = (kind: StructuralEvent["kind"]) => {
    const list = repo.events.filter((e) => e.kind === kind);
    return kind === "restructuring"
      ? [...list].sort((a, b) => byText(a.fromDate ?? "", b.fromDate ?? "") || byText(a.id, b.id))
      : list;
  };
  const rows = GROUPS.map((g) => ({ ...g, events: byKind(g.kind) })).filter(
    (g) => g.events.length > 0,
  );
  const th = "px-4 py-2.5 text-right font-normal whitespace-nowrap";
  return (
    <section className="flex flex-col gap-5" aria-labelledby="events">
      <SectionHead
        title="What changed in the structure"
        id="events"
        aside={
          <span className="tabular">
            {fmt(repo.events.length)} {repo.events.length === 1 ? "change" : "changes"}
          </span>
        }
      />
      <p className="max-w-3xl text-pretty text-muted-foreground">
        Drift is not automatically bad. A change counts as planned when a restructuring commit, a
        decision document or a pull request explains it. A change without one is not called a
        mistake, only unexplained. <ComputedMark className="align-middle" />
      </p>
      {repo.events.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No structural change was found between the two dates in this run.
        </p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full min-w-[520px] text-sm">
              <caption className="sr-only">Structural changes by kind and by stated intent</caption>
              <thead>
                <tr className="border-b text-xs text-muted-foreground">
                  <th scope="col" className="px-4 py-2.5 text-left font-normal">
                    Kind of change
                  </th>
                  <th scope="col" className={th}>
                    Total
                  </th>
                  <th scope="col" className={th}>
                    <span className="inline-flex items-center gap-1.5">
                      <Dot label="planned" /> Planned
                    </span>
                  </th>
                  <th scope="col" className={th}>
                    <span className="inline-flex items-center gap-1.5">
                      <Dot label="no_stated_intent" /> Unexplained
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((g) => {
                  const k = labelCounts(g.events);
                  return (
                    <tr key={g.kind} className="border-b last:border-0">
                      <th scope="row" className="px-4 py-2.5 text-left font-normal">
                        {g.title}
                      </th>
                      <td className="px-4 py-2.5 text-right font-mono tabular">
                        {fmt(g.events.length)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular">{fmt(k.planned)}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-muted-foreground tabular">
                        {fmt(k.none)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t font-medium">
                  <th scope="row" className="px-4 py-2.5 text-left">
                    All changes
                  </th>
                  <td className="px-4 py-2.5 text-right font-mono tabular">
                    {fmt(repo.events.length)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular">{fmt(c.planned)}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular">{fmt(c.none)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <details className="group flex flex-col gap-6">
            <summary className="cursor-pointer self-start rounded-sm text-sm font-medium underline decoration-border underline-offset-4 hover:decoration-foreground">
              Show every change with its evidence
            </summary>
            <div className="mt-6 flex flex-col gap-10">
              <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
                <li className="flex items-center gap-1.5">
                  <ComputedMark /> built from stored facts
                </li>
                <li className="flex items-center gap-1.5">
                  <AiBadge /> written by an AI model, citations checked
                </li>
              </ul>
              {rows.map((g) => (
                <Group key={g.kind} repo={repo} {...g} />
              ))}
            </div>
          </details>
        </>
      )}
    </section>
  );
}
