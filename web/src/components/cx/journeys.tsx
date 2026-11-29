// The journey player: one user action drawn as a line across the layers of the codebase. A dip
// means the request goes down into core code, a rise means the result comes back up. Plain SVG
// and CSS; the only animation is a small packet travelling along the edge being played.
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { findingPath } from "../../cx/address";
import { TYPE } from "../../cx/meta";
import type { RepoBundle } from "../../cx/types";
import type { Journey, JourneyBundle, JourneyStop } from "../../data/journeys";
import { FOCUS, cn } from "./cn";
import { allFindings } from "./finding-fix";

// The player sits in the left two thirds of the page, so it draws on a narrower, taller canvas
// than the wide preview on the report page.
const WIDE = { W: 1000, X0: 190, X1: 950 };
const NARROW = { W: 820, X0: 170, X1: 780 };
const LANE_H = 86;

/** How long the packet takes along one edge, and how long a stop stays open while playing. */
const TRAVEL_MS = 1000;
const DWELL_MS = 1900;

const VIA_TEXT: Record<string, string> = {
  call: "method call",
  queue: "queue, handled later",
  ws: "pushed to the browser",
  find: "step that is a ranked finding",
};

function reducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

/** "A student pushes code for a programming exercise" → "Student pushes code". */
function shortName(name: string): string {
  const s = name.replace(/^(An?|The) /, "").replace(/ for .*$/, "");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

type Pt = { x: number; y: number };

/** A thin outline in the card colour so a label stays readable where a line crosses it. */
const HALO = {
  paintOrder: "stroke",
  stroke: "var(--card)",
  strokeWidth: 4,
  strokeLinejoin: "round",
} as const;

/**
 * Whether each stop's labels go above its node. Lane numbers grow downward. Labels go above on
 * the way down and at peaks, below on the way up and in valleys, so neighbours never stack;
 * two stops in the same lane take opposite sides.
 */
function labelsAbove(stops: JourneyStop[]): boolean[] {
  const out: boolean[] = [];
  stops.forEach((s, i) => {
    const prev = i > 0 ? stops[i - 1].lane : null;
    const next = i < stops.length - 1 ? stops[i + 1].lane : null;
    const L = s.lane;
    let above: boolean;
    if (prev !== null && prev === L) above = !out[i - 1];
    else if (prev === null) above = next === null || next >= L;
    else if (next === null) above = prev > L;
    else if (prev < L && next < L) above = false;
    else if (prev > L && next > L) above = true;
    else if (next === L) above = prev > L;
    else above = next > L;
    out.push(above);
  });
  return out;
}

function edgePath(a: Pt, b: Pt): string {
  const mx = (a.x + b.x) / 2;
  return `M${a.x},${a.y} C${mx},${a.y} ${mx},${b.y} ${b.x},${b.y}`;
}

function edgeKind(s: JourneyStop): "call" | "queue" | "ws" | "find" {
  if (s.findingRank) return "find";
  return s.via?.kind ?? "call";
}

const EDGE_STYLE: Record<string, { stroke: string; dash?: string; width: number; cap?: "round" }> =
  {
    call: { stroke: "var(--grain)", width: 2.5 },
    queue: { stroke: "var(--foreground)", dash: "7 5", width: 2.5 },
    ws: { stroke: "var(--grain)", dash: "2 5", width: 2.5, cap: "round" },
    // A finding step is drawn heavier; vermilion only when the finding is code against a decision.
    find: { stroke: "var(--foreground)", width: 4 },
    against: { stroke: "var(--against)", width: 4 },
  };

// ---- the wave ---------------------------------------------------------------------------

function Wave({
  lanes,
  journey,
  idx,
  travelling,
  onPick,
  against = new Set<number>(),
  compact = false,
}: {
  lanes: string[];
  journey: Journey;
  idx: number;
  /** The edge the packet is on, or null. */
  travelling: number | null;
  onPick?: (i: number) => void;
  /** Ranks of findings that are code against a decision. */
  against?: Set<number>;
  compact?: boolean;
}) {
  const stops = journey.stops;
  const n = stops.length;
  // The still preview packs the lanes closer so the drawing stays short on the report page.
  const { W, X0, X1 } = compact ? WIDE : NARROW;
  const laneH = compact ? 50 : LANE_H;
  const laneY = (i: number) => (compact ? 54 : 56) + i * laneH;
  const pts = stops.map((s, i) => ({
    x: X0 + (i * (X1 - X0)) / Math.max(1, n - 1),
    y: laneY(s.lane),
  }));
  const H = laneY(lanes.length - 1) + (compact ? 46 : 60);
  const sides = labelsAbove(stops);
  const pathRefs = useRef<(SVGPathElement | null)[]>([]);
  const packet = useRef<SVGGElement | null>(null);

  // Moves the packet along the edge being played.
  useEffect(() => {
    const g = packet.current;
    if (!g) return;
    if (travelling === null || reducedMotion()) {
      g.style.opacity = "0";
      return;
    }
    const path = pathRefs.current[travelling];
    if (!path) return;
    const len = path.getTotalLength();
    const start = performance.now();
    let raf = 0;
    g.style.opacity = "1";
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / TRAVEL_MS);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      const p = path.getPointAtLength(len * e);
      g.setAttribute("transform", `translate(${p.x},${p.y})`);
      if (k < 1) raf = requestAnimationFrame(step);
      else g.style.opacity = "0";
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [travelling]);

  const label = travelling !== null ? (stops[travelling + 1]?.payload.type ?? "") : "";

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className={cn("block h-auto w-full", compact ? "min-w-[640px]" : "min-w-[620px]")}
      role="group"
      aria-label={`${journey.name}, ${n} stops`}
    >
      {lanes.map((l, i) => (
        <g key={l}>
          {i % 2 === 0 && (
            <rect
              x={0}
              y={laneY(i) - laneH / 2}
              width={W}
              height={laneH}
              fill="var(--background)"
            />
          )}
          <line x1={0} x2={W} y1={laneY(i)} y2={laneY(i)} stroke="var(--border)" />
          <text x={14} y={laneY(i) + 4} className="fill-muted-foreground font-mono text-[12px]">
            {l}
          </text>
        </g>
      ))}
      {pts.slice(1).map((b, i) => {
        const next = stops[i + 1];
        const kind = next.findingRank && against.has(next.findingRank) ? "against" : edgeKind(next);
        const st = EDGE_STYLE[kind];
        const future = i >= idx && travelling !== i;
        return (
          <path
            key={i}
            ref={(el) => {
              pathRefs.current[i] = el;
            }}
            d={edgePath(pts[i], b)}
            fill="none"
            stroke={st.stroke}
            strokeWidth={st.width}
            strokeDasharray={st.dash}
            strokeLinecap={st.cap}
            className="transition-opacity duration-300"
            opacity={future ? 0.2 : 1}
          />
        );
      })}
      {stops.map((s, i) => {
        const p = pts[i];
        const up = sides[i];
        const on = i === idx && travelling === null;
        const future = i > idx;
        const flag = !!s.findingRank;
        const flagColor =
          s.findingRank && against.has(s.findingRank) ? "var(--against)" : "var(--foreground)";
        return (
          <g
            key={i}
            role={onPick ? "button" : undefined}
            tabIndex={onPick ? 0 : undefined}
            aria-label={onPick ? `Step ${i + 1}: ${s.module}, ${s.label}` : undefined}
            aria-pressed={onPick ? i === idx : undefined}
            onClick={onPick ? () => onPick(i) : undefined}
            onKeyDown={
              onPick
                ? (e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onPick(i);
                    }
                  }
                : undefined
            }
            className={cn("group outline-none", onPick && "cursor-pointer")}
            opacity={future ? 0.45 : 1}
          >
            <circle
              cx={p.x}
              cy={p.y}
              r={on ? 13 : 11}
              fill="var(--card)"
              stroke={on ? "var(--grain)" : flag ? flagColor : "var(--foreground)"}
              strokeWidth={on || flag ? 3 : 1.5}
              className="transition-all duration-200 group-focus-visible:stroke-[3.5]"
            />
            <circle cx={p.x} cy={p.y} r={4.5} fill={on ? "var(--grain)" : "var(--foreground)"} />
            <text
              x={p.x}
              y={up ? p.y - 20 : p.y + 30}
              textAnchor="middle"
              className="fill-foreground font-mono text-[13px] font-semibold"
              style={HALO}
            >
              {s.module}
            </text>
            <text
              x={p.x}
              y={up ? p.y - 36 : p.y + 46}
              textAnchor="middle"
              className="fill-muted-foreground text-[12.5px]"
              style={HALO}
            >
              {s.label}
            </text>
          </g>
        );
      })}
      <g ref={packet} style={{ opacity: 0 }} aria-hidden>
        <rect
          x={-(label.length * 3.6 + 8)}
          y={-34}
          width={label.length * 7.2 + 16}
          height={22}
          rx={4}
          fill="var(--foreground)"
        />
        <text y={-19} textAnchor="middle" className="fill-background font-mono text-[11px]">
          {label}
        </text>
        <circle r={5} fill="var(--foreground)" />
      </g>
    </svg>
  );
}

function Legend() {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
      {Object.entries(VIA_TEXT).map(([k, text]) => {
        const st = EDGE_STYLE[k];
        return (
          <li key={k} className="flex items-center gap-2">
            <svg width="24" height="6" aria-hidden>
              <line
                x1="1"
                x2="23"
                y1="3"
                y2="3"
                stroke={st.stroke}
                strokeWidth={st.width}
                strokeDasharray={st.dash ? "4 3" : undefined}
                strokeLinecap={st.cap}
              />
            </svg>
            {text}
          </li>
        );
      })}
    </ul>
  );
}

// ---- the stop detail --------------------------------------------------------------------

function Payload({ stop, prev }: { stop: JourneyStop; prev: JourneyStop | null }) {
  const before = new Set((prev?.payload.fields ?? []).map((f) => f.key));
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-mono text-sm font-semibold">{stop.payload.type}</span>
        <span className="font-mono text-[11px] text-muted-foreground [overflow-wrap:anywhere]">
          {stop.payload.definedIn}
        </span>
      </div>
      <pre className="overflow-x-auto rounded-md bg-ink py-3 font-mono text-[12.5px] leading-7 text-[#d9dde3]">
        <span className="block px-4 text-[#7c8591]">{"{"}</span>
        {stop.payload.fields.map((f) => {
          const added = prev !== null && !before.has(f.key);
          return (
            <span
              key={f.key}
              className={cn(
                "block border-l-[3px] px-4 pl-[calc(1rem-3px)]",
                added ? "border-[#8fb3e0] bg-[rgba(45,91,148,0.35)]" : "border-transparent",
              )}
            >
              {"  "}
              <span className="text-[#9fc0e8]">{f.key}</span>
              <span className="text-[#7c8591]">: </span>
              <span className="text-[#f1f2f4]">{f.value}</span>
            </span>
          );
        })}
        <span className="block px-4 text-[#7c8591]">{"}"}</span>
      </pre>
      <p className="text-xs text-muted-foreground">
        {prev ? "Highlighted fields are new at this stop. " : ""}Values are an example request.
      </p>
    </div>
  );
}

function StopDetail({
  repo,
  lanes,
  journey,
  idx,
}: {
  repo: RepoBundle;
  lanes: string[];
  journey: Journey;
  idx: number;
}) {
  const s = journey.stops[idx];
  const prev = idx > 0 ? journey.stops[idx - 1] : null;
  const finding = s.findingRank
    ? allFindings(repo).find((f) => f.rank === s.findingRank)
    : undefined;
  return (
    <div className="flex min-w-0 flex-col" aria-live="polite">
      <div className="flex min-w-0 flex-col gap-3 border-b p-5">
        <p className="font-mono text-xs text-muted-foreground">
          Stop {idx + 1} of {journey.stops.length}
          <span className="mx-2 text-border">/</span>
          {lanes[s.lane]}
        </p>
        <p className="text-base leading-snug text-pretty md:text-[1.0625rem]">{s.caption}</p>
        <div className="flex flex-col gap-1 rounded-md border bg-background px-3 py-2.5">
          <code className="font-mono text-xs [overflow-wrap:anywhere]">{s.file}</code>
          <span className="font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]">
            {s.method}
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          {s.via ? (
            <>
              Arrived by <span className="font-medium text-foreground">{s.via.label}</span>
              {prev && (
                <>
                  {" "}
                  from <span className="font-mono text-foreground">{prev.module}</span>
                </>
              )}
            </>
          ) : (
            "Start of the journey"
          )}
        </p>
        {finding && (
          <Link
            to={findingPath(repo.id, finding.slug)}
            className={cn(
              "group flex items-start gap-3 rounded-md bg-ink px-3 py-2.5 text-sm text-ink-foreground",
              FOCUS,
            )}
          >
            <span className="font-mono font-semibold">#{finding.rank}</span>
            <span className="min-w-0 flex-1">
              {finding.title}
              <span className="mt-0.5 block text-xs underline underline-offset-2 opacity-80 group-hover:opacity-100">
                Open the finding, its graph and its code
              </span>
            </span>
          </Link>
        )}
      </div>
      <div className="min-w-0 p-5 pt-4">
        <Payload stop={s} prev={prev} />
      </div>
    </div>
  );
}

// ---- the player -------------------------------------------------------------------------

const ctlBase =
  "inline-flex h-8 min-w-8 items-center justify-center gap-1.5 rounded-md border px-2.5 font-mono text-xs transition-colors disabled:opacity-40";
const ctl = cn(ctlBase, "bg-card hover:bg-muted", FOCUS);
const ctlPrimary = cn(
  ctlBase,
  "border-foreground bg-foreground px-3 text-background hover:bg-foreground/85",
  FOCUS,
);

export function JourneyPlayer({
  repo,
  bundle,
  start,
}: {
  repo: RepoBundle;
  bundle: JourneyBundle;
  /** The journey id and 0-based stop to open first, from the address. */
  start?: { journey: string | null; stop: number };
}) {
  const startJ = Math.max(
    0,
    bundle.journeys.findIndex((j) => j.id === start?.journey),
  );
  const [jIdx, setJIdx] = useState(startJ);
  const [idx, setIdx] = useState(() =>
    Math.max(0, Math.min(bundle.journeys[startJ].stops.length - 1, start?.stop ?? 0)),
  );
  const [playing, setPlaying] = useState(false);
  const [travelling, setTravelling] = useState<number | null>(null);
  const journey = bundle.journeys[jIdx];
  const last = journey.stops.length - 1;

  const stop = useCallback(() => {
    setPlaying(false);
    setTravelling(null);
  }, []);
  const go = useCallback(
    (i: number) => {
      stop();
      setIdx(Math.max(0, Math.min(last, i)));
    },
    [last, stop],
  );

  // While playing: travel one edge, open the stop it reaches, stay there a moment, repeat.
  useEffect(() => {
    if (!playing) return;
    if (travelling === null) {
      if (idx >= last) {
        setPlaying(false);
        return;
      }
      const t = window.setTimeout(() => setTravelling(idx), DWELL_MS);
      return () => window.clearTimeout(t);
    }
    const t = window.setTimeout(
      () => {
        setTravelling(null);
        setIdx(travelling + 1);
      },
      reducedMotion() ? 0 : TRAVEL_MS,
    );
    return () => window.clearTimeout(t);
  }, [playing, travelling, idx, last]);

  const togglePlay = () => {
    if (playing) return stop();
    const from = idx >= last ? 0 : idx;
    setIdx(from);
    setPlaying(true);
    setTravelling(from);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).tagName === "BUTTON" && e.key === " ") return;
    if (e.key === "ArrowRight") go(idx + 1);
    else if (e.key === "ArrowLeft") go(idx - 1);
  };

  const modules = useMemo(() => new Set(journey.stops.map((s) => s.module)).size, [journey]);
  const findingSteps = journey.stops.filter((s) =>
    allFindings(repo).some((f) => f.rank === s.findingRank),
  ).length;
  const against = useMemo(
    () =>
      new Set(
        allFindings(repo)
          .filter((f) => TYPE[f.type].group === "Decision exception")
          .map((f) => f.rank),
      ),
    [repo],
  );

  return (
    <div className="overflow-hidden rounded-lg border bg-card" onKeyDown={onKey}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
        <div
          role="group"
          aria-label="Journey"
          className="flex flex-wrap gap-0.5 rounded-md border bg-background p-0.5"
        >
          {bundle.journeys.map((j, i) => (
            <button
              key={j.id}
              type="button"
              aria-pressed={i === jIdx}
              onClick={() => {
                stop();
                setJIdx(i);
                setIdx(0);
              }}
              className={cn(
                "rounded-[5px] px-2.5 py-1 text-[13px] transition-colors",
                i === jIdx
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground",
                FOCUS,
              )}
            >
              {shortName(j.name)}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className={ctl}
            onClick={() => go(idx - 1)}
            disabled={idx === 0}
            aria-label="Previous stop"
          >
            <ChevronLeft className="size-4" aria-hidden />
          </button>
          <button
            type="button"
            className={ctlPrimary}
            onClick={togglePlay}
            aria-label={playing ? "Pause journey" : "Play journey"}
          >
            {playing ? (
              <Pause className="size-3.5" aria-hidden />
            ) : (
              <Play className="size-3.5" aria-hidden />
            )}
            {playing ? "Pause" : "Play"}
          </button>
          <button
            type="button"
            className={ctl}
            onClick={() => go(idx + 1)}
            disabled={idx === last}
            aria-label="Next stop"
          >
            <ChevronRight className="size-4" aria-hidden />
          </button>
        </div>
      </div>
      <div className="grid lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="min-w-0 border-b lg:border-r lg:border-b-0">
          <div className="flex flex-col gap-0.5 border-b px-4 py-3">
            <p className="font-semibold tracking-tight">{journey.name}</p>
            <p className="text-sm text-muted-foreground">
              {journey.stops.length} stops through {modules} modules
              {findingSteps > 0 &&
                `, ${findingSteps} ${findingSteps === 1 ? "step is a ranked finding" : "steps are ranked findings"}`}
              .
            </p>
          </div>
          <div className="overflow-x-auto border-b">
            <Wave
              lanes={bundle.lanes}
              journey={journey}
              idx={idx}
              travelling={travelling}
              onPick={go}
              against={against}
            />
          </div>
          <div className="px-4 py-2.5">
            <Legend />
          </div>
        </div>
        <StopDetail repo={repo} lanes={bundle.lanes} journey={journey} idx={idx} />
      </div>
    </div>
  );
}

/** A still drawing of one journey for the report page. */
export function JourneyPreview({ bundle, journey }: { bundle: JourneyBundle; journey: Journey }) {
  return (
    <Wave
      lanes={bundle.lanes}
      journey={journey}
      idx={journey.stops.length - 1}
      travelling={null}
      compact
    />
  );
}
