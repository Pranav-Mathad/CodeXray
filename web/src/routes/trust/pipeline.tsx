// The seven stages as one row, the five computed ones apart from the two on top, each with the
// number this run stored for it. The same seven stages the challenge brief names.
import { ChevronRight } from "lucide-react";
import { AiBadge } from "../../components/cx/badges";
import { cn } from "../../components/cx/cn";
import { fmt } from "../../cx/meta";
import type { RepoBundle } from "../../cx/types";
import { COMPUTED, ON_TOP, type Stage } from "./stages";

const SHORT: Record<number, string> = {
  1: "History, dated snapshots, AI markers",
  2: "Every file, any language, one grammar each",
  3: "Modules, files, functions per snapshot",
  4: "This page: map, close-ups, code",
  5: "Decisions, pressure points, drift",
  6: "Reads decisions, judges exceptions",
  7: "Ranks by arithmetic, writes the report",
};

function Box({ repo, s, last }: { repo: RepoBundle; s: Stage; last: boolean }) {
  const num = s.numbers(repo)[0];
  return (
    <li className="relative flex min-w-0">
      <div
        className={cn(
          "flex min-w-0 flex-1 flex-col gap-1.5 rounded-md border bg-card p-3",
          s.ai && "border-dashed border-foreground/50",
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-xs text-muted-foreground tabular">{s.n}</span>
          {s.ai && <AiBadge />}
        </div>
        <p className="font-semibold leading-tight">{s.name}</p>
        <p className="text-xs leading-snug text-pretty text-muted-foreground">{SHORT[s.n]}</p>
        {num && (
          <p className="mt-auto pt-1 font-mono text-xs">
            <span className="font-semibold tabular">{fmt(num[0])}</span>{" "}
            <span className="text-muted-foreground">{num[1]}</span>
          </p>
        )}
      </div>
      {!last && (
        <ChevronRight
          className="absolute top-1/2 -right-3.5 z-10 hidden size-4 -translate-y-1/2 text-muted-foreground lg:block"
          aria-hidden
        />
      )}
    </li>
  );
}

export function Pipeline({ repo }: { repo: RepoBundle }) {
  const all = [...COMPUTED, ...ON_TOP];
  return (
    <div className="flex flex-col gap-3">
      <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7 lg:gap-5">
        {all.map((s, i) => (
          <Box key={s.n} repo={repo} s={s} last={i === all.length - 1} />
        ))}
      </ol>
      <div className="hidden grid-cols-7 gap-5 lg:grid" aria-hidden>
        <div className="col-span-5 flex flex-col gap-1.5">
          <span className="h-1 rounded-full bg-grain" />
          <span className="text-sm font-medium text-grain">
            Stages 1 to 5: deterministic engineering, no AI model
          </span>
        </div>
        <div className="col-span-2 flex flex-col gap-1.5">
          <span className="h-1 rounded-full bg-foreground" />
          <span className="text-sm font-medium">Stages 6 and 7: AI on top of the facts</span>
        </div>
      </div>
      <p className="text-sm text-muted-foreground lg:hidden">
        Stages 1 to 5 are deterministic engineering with no AI model. Stages 6 and 7 sit on top of
        the facts.
      </p>
    </div>
  );
}
