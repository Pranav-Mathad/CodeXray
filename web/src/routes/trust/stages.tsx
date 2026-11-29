// How the report was made: the seven stages, the five computed ones apart from the two on
// top, each with this run's stored numbers where the bundle holds them.
import type { ReactNode } from "react";
import { ComputedMark } from "../../components/cx/badges";
import { Chip, Panel, SectionHead } from "../../components/cx/primitives";
import { fmt } from "../../cx/meta";
import type { RepoBundle } from "../../cx/types";

export interface Stage {
  n: number;
  name: string;
  does: string;
  /** Stored numbers for this run, as [value, noun]; an empty list shows none. */
  numbers: (repo: RepoBundle) => [number, string][];
  ai?: boolean;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** Numbers that are present in the bundle; a list that is empty in this run shows nothing. */
const when = (ok: boolean, value: number, noun: string): [number, string][] =>
  ok ? [[value, noun]] : [];

export const COMPUTED: Stage[] = [
  {
    n: 1,
    name: "Repository",
    does: "Reads the full history of the default branch with renames followed, flags bot, oversized and restructuring commits without deleting them, notes explicit AI markers, and fixes each dated snapshot to a commit.",
    numbers: (r) =>
      when(
        r.snapshots.length > 0,
        r.snapshots.length,
        plural(r.snapshots.length, "snapshot", "snapshots"),
      ),
  },
  {
    n: 2,
    name: "Parse",
    does: "Reads each file with an off-the-shelf grammar chosen by its extension, then links files by import paths and by names shared within a folder. No code is written per language.",
    numbers: (r) => {
      const files = r.coverage.reduce((s, c) => s + c.files, 0);
      return [
        ...when(r.coverage.length > 0, files, "files read"),
        ...when(
          r.coverage.length > 0,
          r.coverage.length,
          plural(r.coverage.length, "language", "languages"),
        ),
      ];
    },
  },
  {
    n: 3,
    name: "Model",
    does: "Builds one nested map per snapshot, from modules down to functions, with names that stay the same across dates so two snapshots can be compared. Modules come from build units or folders.",
    numbers: (r) => {
      const now = r.modules.filter((m) => m.presentAtEnd).length;
      return when(now > 0, now, plural(now, "module", "modules"));
    },
  },
  {
    n: 4,
    name: "Visualize",
    does: "Shows the map as this static page: a grid of modules, close-ups of single findings and the code behind each claim. It reads stored files only and never calls a model.",
    numbers: () => [],
  },
  {
    n: 5,
    name: "Analyze",
    does: "Checks each decision against the map at every snapshot, finds pressure points from links and change history, and measures the project yardsticks and what changed between dates.",
    numbers: (r) =>
      when(
        r.decisions.length > 0,
        r.decisions.length,
        plural(r.decisions.length, "decision checked", "decisions checked"),
      ),
  },
];

export const ON_TOP: Stage[] = [
  {
    n: 6,
    name: "LLM Judge",
    does: "A model reads written decisions into proposed rules, judges whether an exception looks deliberate, and describes modules. It never detects, counts or ranks.",
    numbers: (r) => {
      const calls = r.usage.reduce((s, u) => s + u.calls, 0);
      return when(r.usage.length > 0, calls, plural(calls, "AI call", "AI calls"));
    },
    ai: true,
  },
  {
    n: 7,
    name: "Explain",
    does: "Orders findings by fixed arithmetic and writes this report. Text from the model appears beside a finding with its badge and does not change its place.",
    numbers: (r) => {
      const ranked = r.findings.length + r.supporting.length;
      return when(ranked > 0, ranked, plural(ranked, "finding ranked", "findings ranked"));
    },
  },
];

function StageRow({ repo, s }: { repo: RepoBundle; s: Stage }) {
  const numbers = s.numbers(repo);
  return (
    <li className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 px-4 py-4 md:grid-cols-[2rem_8.5rem_minmax(0,1fr)_11rem] md:items-baseline">
      <span className="font-mono text-sm font-semibold text-muted-foreground tabular">{s.n}</span>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium md:flex-col md:items-start">
        {s.name}
        {s.ai ? <Chip tone="ink">uses a model</Chip> : null}
      </span>
      <p className="col-start-2 text-sm leading-relaxed text-pretty text-muted-foreground md:col-start-3 md:row-start-1">
        {s.does}
      </p>
      {numbers.length > 0 && (
        <dl className="col-start-2 flex flex-wrap gap-x-4 gap-y-0.5 font-mono text-xs md:col-start-4 md:row-start-1 md:flex-col md:items-end">
          {numbers.map(([v, noun]) => (
            <div key={noun} className="flex items-baseline gap-1.5 whitespace-nowrap">
              <dt className="order-2 text-muted-foreground">{noun}</dt>
              <dd className="order-1 font-semibold text-foreground tabular">{fmt(v)}</dd>
            </div>
          ))}
        </dl>
      )}
    </li>
  );
}

function Group({
  repo,
  title,
  note,
  stages,
}: {
  repo: RepoBundle;
  title: string;
  note: ReactNode;
  stages: Stage[];
}) {
  return (
    <Panel className="flex flex-col">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b px-4 py-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">{note}</span>
      </div>
      <ol className="flex flex-col divide-y">
        {stages.map((s) => (
          <StageRow key={s.n} repo={repo} s={s} />
        ))}
      </ol>
    </Panel>
  );
}

export function Stages({ repo }: { repo: RepoBundle }) {
  return (
    <section className="flex flex-col gap-4" aria-labelledby="stages">
      <SectionHead title="How this report was made" id="stages" />
      <Group
        repo={repo}
        title="Stages 1 to 5: computed from the code and its history"
        note={
          <>
            no AI model <ComputedMark />
          </>
        }
        stages={COMPUTED}
      />
      <Group
        repo={repo}
        title="Stages 6 and 7: on top of the facts"
        note="The model works only in stage 6. Stage 7 uses fixed arithmetic."
        stages={ON_TOP}
      />
    </section>
  );
}
