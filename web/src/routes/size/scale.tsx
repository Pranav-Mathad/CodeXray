// The one colour scale of the size screen: cividis for the share of lines that arrived after
// the comparison date (spec.md §10.5), shown as ten flat steps so no gradient is drawn.
import { interpolateCividis } from "d3-scale-chromatic";
import { cn } from "../../components/cx/cn";

const STEPS = 10;

/** The step colour for a share from 0 to 1. */
export function shareColor(share: number): string {
  const clamped = Math.max(0, Math.min(1, share));
  const step = Math.min(STEPS - 1, Math.floor(clamped * STEPS));
  return interpolateCividis((step + 0.5) / STEPS);
}

export function Swatch({ share, className }: { share: number | null; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("inline-block size-2.5 shrink-0 rounded-[2px] border", className)}
      style={
        share === null ? undefined : { background: shareColor(share), borderColor: "transparent" }
      }
    />
  );
}

export function ShareLegend({ sponsor, className }: { sponsor: string; className?: string }) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-6 gap-y-2 font-mono text-[11px] text-muted-foreground",
        className,
      )}
    >
      <span>area: lines of code</span>
      <span className="flex items-center gap-2">
        colour: share of lines that arrived after {sponsor}
        <span className="flex items-center gap-1.5">
          0%
          <span className="flex" aria-hidden>
            {Array.from({ length: STEPS }, (_, i) => (
              <span
                key={i}
                className="h-2.5 w-4"
                style={{ background: interpolateCividis((i + 0.5) / STEPS) }}
              />
            ))}
          </span>
          100%
        </span>
      </span>
      <span className="flex items-center gap-1.5">
        <Swatch share={null} className="bg-muted" /> no value (test or generated file)
      </span>
    </div>
  );
}
