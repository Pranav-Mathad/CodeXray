// A long list shows its first few items and a button for the rest.
import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { FOCUS, cn } from "../../components/cx/cn";
import { fmt } from "../../cx/meta";

export function useShowMore<T>(items: readonly T[], first: number) {
  const [all, setAll] = useState(false);
  return {
    shown: all ? items : items.slice(0, first),
    all,
    toggle: () => setAll((v) => !v),
    more: items.length > first,
  };
}

export function ShowMoreButton({
  total,
  first,
  all,
  onToggle,
  noun,
  controls,
  className,
}: {
  total: number;
  first: number;
  all: boolean;
  onToggle: () => void;
  /** Plural noun, for example "statements". */
  noun: string;
  /** Id of the list the button opens. */
  controls: string;
  className?: string;
}) {
  if (total <= first) return null;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={all}
      aria-controls={controls}
      className={cn(
        "inline-flex items-center gap-1.5 self-start rounded-md border bg-card px-3 py-1.5 text-sm hover:bg-muted",
        FOCUS,
        className,
      )}
    >
      {all ? `Show the first ${fmt(first)}` : `Show all ${fmt(total)} ${noun}`}
      <ChevronDown
        className={cn("size-3.5 text-muted-foreground transition-transform", all && "rotate-180")}
        aria-hidden
      />
    </button>
  );
}
