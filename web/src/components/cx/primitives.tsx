import type { ReactNode } from "react";
import { STATUS } from "../../cx/meta";
import type { Status } from "../../cx/types";
import { cn } from "./cn";

export function Logo({ className }: { className?: string }) {
  // 3×3 dependency grid: upper cells with the grain, one lower cell against it.
  const cells = [0, 1, 1, 0, 0, 1, 2, 0, 0];
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-5 grid-cols-3 gap-px rounded-[3px] bg-foreground p-[3px]",
        className,
      )}
    >
      {cells.map((c, i) => (
        <span
          key={i}
          className={cn(
            "rounded-[1px]",
            c === 1 && "bg-primary-foreground",
            c === 2 && "bg-accent",
            c === 0 && "bg-primary-foreground/15",
          )}
        />
      ))}
    </span>
  );
}

export function StatusDot({ status, className }: { status: Status; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("inline-block size-2 shrink-0 rounded-full", className)}
      style={{ background: STATUS[status].color }}
    />
  );
}

export function StatusPill({ status }: { status: Status }) {
  const s = STATUS[status];
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap"
      style={{
        borderColor: `${s.color}55`,
        background: `${s.color}14`,
        color: "var(--foreground)",
      }}
      title={s.hint}
    >
      <StatusDot status={status} />
      {s.label}
    </span>
  );
}

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p
      className={cn(
        "font-mono text-[11px] tracking-[0.14em] text-muted-foreground uppercase",
        className,
      )}
    >
      {children}
    </p>
  );
}

export function SectionHead({
  eyebrow,
  title,
  aside,
  id,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  aside?: ReactNode;
  id?: string;
}) {
  return (
    <div className="flex flex-col gap-3 border-b pb-3 md:flex-row md:items-end md:justify-between">
      <div className="flex flex-col gap-1">
        {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
        <h2 id={id} className="text-xl font-semibold tracking-tight text-balance">
          {title}
        </h2>
      </div>
      {aside && <div className="text-sm text-muted-foreground">{aside}</div>}
    </div>
  );
}

export function Mono({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn("font-mono text-[0.92em]", className)}>{children}</span>;
}

export function Chip({
  children,
  className,
  tone = "default",
}: {
  children: ReactNode;
  className?: string;
  tone?: "default" | "ink" | "accent" | "grain";
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 font-mono text-[11px] leading-none whitespace-nowrap",
        tone === "default" && "bg-muted text-muted-foreground",
        tone === "ink" && "bg-ink text-ink-foreground",
        tone === "accent" && "bg-accent/12 text-accent",
        tone === "grain" && "bg-primary/10 text-primary",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Panel({
  children,
  className,
  labelledBy,
}: {
  children: ReactNode;
  className?: string;
  /** Id of the panel's own title; the panel is then a named region. */
  labelledBy?: string;
}) {
  return (
    <div
      className={cn("rounded-lg border bg-card", className)}
      role={labelledBy ? "region" : undefined}
      aria-labelledby={labelledBy}
    >
      {children}
    </div>
  );
}

/** Renders `backticked` spans in computed or AI prose as code identifiers. */
export function Prose({ text, className }: { text: string; className?: string }) {
  const parts = text.split(/(`[^`]+`)/g);
  return (
    <p className={cn("leading-relaxed text-pretty", className)}>
      {parts.map((p, i) =>
        p.startsWith("`") ? (
          <code key={i} className="rounded-sm bg-muted px-1 py-px font-mono text-[0.88em]">
            {p.slice(1, -1)}
          </code>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </p>
  );
}
