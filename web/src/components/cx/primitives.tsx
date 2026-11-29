import { type ReactNode, useId } from "react";
import { STATUS } from "../../cx/meta";
import type { Status } from "../../cx/types";
import { cn } from "./cn";

/**
 * The CodeXray mark: an X whose rising stroke is cut where the falling one crosses it. Drawn in
 * the current text colour so it follows the theme.
 */
export function Logo({ className }: { className?: string }) {
  const id = useId();
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn("size-[22px] shrink-0", className)}>
      <defs>
        <mask id={id} maskUnits="userSpaceOnUse">
          <rect width="32" height="32" fill="white" />
          <path d="M5 5 27 27" stroke="black" strokeWidth="9.2" />
        </mask>
      </defs>
      <g fill="none" stroke="currentColor" strokeWidth="4.6" strokeLinecap="butt">
        <g mask={`url(#${id})`}>
          <path d="M26.2 4.6 14.4 16.4" />
          <path d="M17.6 15.6 5.8 27.4" />
        </g>
        <path d="M5.4 5.4 26.6 26.6" />
      </g>
    </svg>
  );
}

/** The mark and the name together, as on the brand image. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-3", className)}>
      <Logo />
      <span
        className="text-[17px] leading-none tracking-[-0.02em]"
        style={{ fontFamily: '"Supreme", var(--font-sans)', fontWeight: 650 }}
      >
        CodeXray
      </span>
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
