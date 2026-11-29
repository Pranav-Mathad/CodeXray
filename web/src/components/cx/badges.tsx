// Where a sentence or a value comes from (spec.md §10.3): every sentence an AI model wrote carries
// a small "AI" badge, everything else is marked computed, and a value the bundle does not
// hold says so instead of showing a zero.
import { cn } from "./cn";

/** Marks text written by the AI and kept because it passed every check (spec.md §8.4). */
export function AiBadge({ className }: { className?: string }) {
  return (
    <span
      data-source="ai"
      title="Written by an AI model; every citation in it was checked against the code"
      className={cn(
        "inline-flex items-center rounded-sm border border-foreground/40 px-1 py-px font-mono text-[9px] leading-none font-semibold tracking-wide text-foreground",
        className,
      )}
    >
      AI
    </span>
  );
}

/** Marks text or numbers built by arithmetic and fixed templates from stored facts. */
export function ComputedMark({ className }: { className?: string }) {
  return (
    <span
      data-source="computed"
      title="Built from stored facts by fixed rules, without an AI model"
      className={cn(
        "inline-flex items-center font-mono text-[10px] leading-none tracking-wide text-muted-foreground",
        className,
      )}
    >
      computed
    </span>
  );
}

/** Stands in for a value this run did not measure. */
export function NotMeasured({ className }: { className?: string }) {
  return (
    <span
      data-state="not-measured"
      className={cn("font-mono text-[11px] text-muted-foreground italic", className)}
    >
      not measured in this run
    </span>
  );
}
