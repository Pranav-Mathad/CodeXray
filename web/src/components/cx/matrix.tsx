// The module grid (spec.md §10.2 screen 2, §10.5): rows use columns, foundations last, so
// links with the grain sit above the diagonal and links against it below. Up to 22,000
// cells, so the cells are drawn on a canvas; labels, focus, selection and the tooltip are
// small DOM layers on top, and the keyboard moves one active cell that screen readers read
// through `aria-activedescendant`.
import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { fmt } from "../../cx/meta";
import type { ModuleInfo } from "../../cx/types";
import { FOCUS, cn } from "./cn";
import { cellIndex } from "./map-model";

export type Cell = [number, number];
type Density = "fit" | "names";

export interface MatrixProps {
  modules: ModuleInfo[];
  /** Counts to colour by, rows use columns, in `modules` order. */
  values: number[][];
  /** The count that gets the strongest colour; shared by every view. */
  max: number;
  /** Cells of the top findings, by `cellIndex`: outlined. */
  flagged: ReadonlySet<number>;
  /** Cells of one finding to bring forward; everything else is dimmed. */
  emphasis?: ReadonlySet<number> | null;
  /** Cells a stored change touches, by `cellIndex`: dashed outline. */
  changed?: ReadonlyMap<number, { before: number; after: number }> | null;
  /** How a change's two counts are named in the tooltip, for example "in the simulation". */
  changeSource?: string;
  selected: Cell | null;
  onSelect: (cell: Cell | null) => void;
  /** A module whose row and column are highlighted. */
  picked?: number | null;
  compact?: boolean;
  /** The grid's accessible name, for example "Module grid at 2025-03-01". */
  label: string;
  /** Shown to the right of the hint line under the grid (the legend). */
  footer?: ReactNode;
}

// Sizes in CSS pixels.
const NAMES_LABEL_W = 176;
const NUMBER_LABEL_W = 34;
const HEAD_H = 22;
const COMPACT_HEAD_H = 14;
const NAMES_MIN_CELL = 12;
const FIT_MIN_CELL = 4;
const COMPACT_MIN_CELL = 3;
const MAX_CELL = 36;
const COMPACT_MAX_CELL = 26;

function token(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

const pad2 = (i: number, n: number) => String(i + 1).padStart(n >= 100 ? 3 : 2, "0");

/** Every k-th axis number, so numbers of `digits` characters do not overlap. */
const numberStep = (cell: number, digits: number, font: number) =>
  Math.max(1, Math.ceil((digits * font * 0.62 + 3) / cell));

function times(v: number): string {
  return v === 1 ? "1 time" : `${fmt(v)} times`;
}

/** The accessible name of one cell, with full module paths. */
export function cellName(
  modules: ModuleInfo[],
  values: number[][],
  [i, j]: Cell,
  change?: { before: number; after: number },
  changeSource = "",
): string {
  const src = modules[i]!;
  const dst = modules[j]!;
  const only = (m: ModuleInfo) => (m.presentAtEnd ? "" : " (exists only at the before date)");
  if (i === j) return `${src.path}${only(src)}, the module itself`;
  const v = values[i]![j]!;
  const head = `${src.path}${only(src)} uses ${dst.path}${only(dst)}`;
  const body =
    v === 0 ? `${head}, no links` : `${head} ${times(v)}, ${i > j ? "against" : "with"} the grain`;
  return change
    ? `${body}; ${fmt(change.before)} to ${fmt(change.after)} links ${changeSource}`.trim()
    : body;
}

export function Matrix({
  modules,
  values,
  max,
  flagged,
  emphasis,
  changed,
  changeSource = "",
  selected,
  onSelect,
  picked = null,
  compact = false,
  label,
  footer,
}: MatrixProps) {
  const n = modules.length;
  const baseId = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<Cell | null>(null);
  const [active, setActive] = useState<Cell | null>(selected);
  const [focused, setFocused] = useState(false);
  const [choice, setChoice] = useState<Density | null>(null);

  useLayoutEffect(() => {
    const element = boxRef.current;
    if (!element) return;
    setWidth(Math.floor(element.clientWidth));
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.floor(entry.contentRect.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Names on the axis need 12 px rows; when they do not fit, the grid fits its panel and
  // the axis shows numbers, unless the reader asks for names.
  const namesFit = n * NAMES_MIN_CELL + NAMES_LABEL_W <= width;
  const density: Density = compact ? "fit" : (choice ?? (namesFit ? "names" : "fit"));
  const labelW = compact ? 0 : density === "names" ? NAMES_LABEL_W : NUMBER_LABEL_W;
  const headH = compact ? COMPACT_HEAD_H : HEAD_H;
  const room = Math.max(0, width - labelW);
  const fitted = n > 0 ? Math.floor(room / n) : MAX_CELL;
  const cell = compact
    ? Math.max(COMPACT_MIN_CELL, Math.min(COMPACT_MAX_CELL, fitted))
    : Math.max(density === "names" ? NAMES_MIN_CELL : FIT_MIN_CELL, Math.min(MAX_CELL, fitted));
  const side = n * cell;

  // Follow a selection made outside, such as from the address bar.
  useEffect(() => {
    if (selected) setActive(selected);
  }, [selected?.[0], selected?.[1]]);

  // Draw only when what is drawn changes; hover and focus never redraw the canvas.
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext?.("2d");
    if (!canvas || !ctx || width === 0) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(side * ratio);
    canvas.height = Math.round(side * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    drawGrid(ctx, { values, n, cell, max, flagged, emphasis, changed });
  }, [values, n, cell, side, max, flagged, emphasis, changed, width]);

  const reveal = useCallback(
    ([i, j]: Cell) => {
      const box = scrollRef.current;
      if (!box) return;
      const x = labelW + j * cell;
      const y = headH + i * cell;
      if (x < box.scrollLeft + labelW) box.scrollLeft = x - labelW - cell;
      else if (x + cell > box.scrollLeft + box.clientWidth)
        box.scrollLeft = x + 2 * cell - box.clientWidth;
      if (y < box.scrollTop + headH) box.scrollTop = y - headH - cell;
      else if (y + cell > box.scrollTop + box.clientHeight)
        box.scrollTop = y + 2 * cell - box.clientHeight;
    },
    [labelW, headH, cell],
  );

  // Bring a selection from the address bar into the panel's view once the size is known.
  useEffect(() => {
    if (selected && width > 0) reveal(selected);
  }, [width > 0, density]);

  const cellAt = (event: MouseEvent<HTMLDivElement>): Cell | null => {
    const rect = event.currentTarget.getBoundingClientRect();
    const j = Math.floor((event.clientX - rect.left) / cell);
    const i = Math.floor((event.clientY - rect.top) / cell);
    return i >= 0 && j >= 0 && i < n && j < n ? [i, j] : null;
  };

  const onMove = (event: MouseEvent<HTMLDivElement>) => {
    const at = cellAt(event);
    if (at?.[0] !== hover?.[0] || at?.[1] !== hover?.[1]) setHover(at);
  };

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (n === 0) return;
    const [i, j] = active ?? [0, 0];
    let next: Cell | null = null;
    switch (event.key) {
      case "ArrowUp":
        next = [Math.max(0, i - 1), j];
        break;
      case "ArrowDown":
        next = [Math.min(n - 1, i + 1), j];
        break;
      case "ArrowLeft":
        next = [i, Math.max(0, j - 1)];
        break;
      case "ArrowRight":
        next = [i, Math.min(n - 1, j + 1)];
        break;
      case "Home":
        next = [i, 0];
        break;
      case "End":
        next = [i, n - 1];
        break;
      case "PageUp":
        next = [Math.max(0, i - 10), j];
        break;
      case "PageDown":
        next = [Math.min(n - 1, i + 10), j];
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        onSelect([i, j]);
        return;
      case "Escape":
        if (selected) {
          event.preventDefault();
          onSelect(null);
        }
        return;
      default:
        return;
    }
    event.preventDefault();
    setHover(null);
    setActive(next);
    reveal(next);
  };

  const shown = hover ?? (focused ? active : null);
  const band = shown ?? selected;
  const change = (c: Cell | null) => (c ? changed?.get(cellIndex(n, c[0], c[1])) : undefined);
  const activeId = active ? `${baseId}-c${active[0]}-${active[1]}` : undefined;

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {!compact && (
        <div className="flex items-center justify-end gap-2 font-mono text-[11px] text-muted-foreground">
          <span id={`${baseId}-size`}>Axis</span>
          <div
            role="radiogroup"
            aria-labelledby={`${baseId}-size`}
            className="inline-flex rounded-md border bg-card p-0.5"
          >
            {(
              [
                ["fit", "Numbers, fit"],
                ["names", "Names"],
              ] as const
            ).map(([d, text]) => (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={density === d}
                onClick={() => setChoice(d)}
                className={cn(
                  "rounded-[4px] px-2 py-0.5 transition-colors",
                  density === d
                    ? "bg-foreground text-background"
                    : "text-muted-foreground hover:text-foreground",
                  FOCUS,
                )}
              >
                {text}
              </button>
            ))}
          </div>
        </div>
      )}
      <div ref={boxRef} className={cn(compact ? "w-full" : "w-full rounded-lg border bg-card p-3")}>
        <div
          ref={scrollRef}
          className={cn(
            "relative max-w-full",
            // A grid wider than its panel scrolls inside it, never the page.
            compact ? "overflow-x-auto overscroll-x-contain" : "overflow-auto overscroll-contain",
            !compact && density === "names" && "max-h-[78vh]",
          )}
        >
          <div
            className="mx-auto grid w-max"
            style={{
              gridTemplateColumns: `${labelW}px ${side}px`,
              gridTemplateRows: `${headH}px ${side}px`,
            }}
          >
            <div className="sticky top-0 left-0 z-30 bg-card" />
            <div className="sticky top-0 z-20 bg-card">
              <ColumnNumbers n={n} cell={cell} headH={headH} compact={compact} />
              {band && <ColumnMark j={band[1]} n={n} cell={cell} headH={headH} />}
            </div>
            <div className="sticky left-0 z-20 bg-card">
              {!compact && (
                <RowLabels modules={modules} cell={cell} labelW={labelW} density={density} />
              )}
              {!compact && band && (
                <RowMark
                  m={modules[band[0]]!}
                  i={band[0]}
                  n={n}
                  cell={cell}
                  labelW={labelW}
                  density={density}
                />
              )}
            </div>

            <div
              role="grid"
              tabIndex={0}
              aria-label={`${label}. ${n} modules; rows use columns; cells below the diagonal go against the grain. Arrow keys move, Enter lists a cell's links, Escape clears.`}
              aria-rowcount={n}
              aria-colcount={n}
              aria-activedescendant={focused ? activeId : undefined}
              className="relative cursor-pointer outline-none"
              style={{ width: side, height: side }}
              onFocus={() => {
                setFocused(true);
                if (!active && n > 0) setActive(selected ?? [0, Math.min(1, n - 1)]);
              }}
              onBlur={() => setFocused(false)}
              onKeyDown={onKey}
              onMouseMove={onMove}
              onMouseLeave={() => setHover(null)}
              onClick={(event) => {
                const at = cellAt(event);
                if (!at) return;
                setActive(at);
                onSelect(at);
              }}
            >
              <canvas
                ref={canvasRef}
                aria-hidden
                className="absolute inset-0 block"
                style={{ width: side, height: side }}
              />
              {picked !== null && picked >= 0 && picked < n && (
                <>
                  <div
                    aria-hidden
                    className="pointer-events-none absolute left-0 bg-primary/10"
                    style={{ top: picked * cell, height: cell, width: side }}
                  />
                  <div
                    aria-hidden
                    className="pointer-events-none absolute top-0 bg-primary/10"
                    style={{ left: picked * cell, width: cell, height: side }}
                  />
                </>
              )}
              {band && (
                <>
                  <div
                    aria-hidden
                    className="pointer-events-none absolute left-0 bg-foreground/[0.06]"
                    style={{ top: band[0] * cell, height: cell, width: side }}
                  />
                  <div
                    aria-hidden
                    className="pointer-events-none absolute top-0 bg-foreground/[0.06]"
                    style={{ left: band[1] * cell, width: cell, height: side }}
                  />
                </>
              )}
              {selected && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute rounded-[2px] border-2 border-foreground"
                  style={{
                    left: selected[1] * cell - 2,
                    top: selected[0] * cell - 2,
                    width: cell + 4,
                    height: cell + 4,
                  }}
                />
              )}
              {active && (
                <div
                  role="row"
                  aria-rowindex={active[0] + 1}
                  className="pointer-events-none absolute left-0"
                  style={{ top: active[0] * cell, height: cell, width: side }}
                >
                  <div
                    key={activeId}
                    id={activeId}
                    role="gridcell"
                    aria-colindex={active[1] + 1}
                    aria-selected={
                      selected !== null && selected[0] === active[0] && selected[1] === active[1]
                    }
                    aria-label={cellName(modules, values, active, change(active), changeSource)}
                    className={cn(
                      "absolute top-0",
                      focused && "rounded-[2px] outline-2 outline-offset-2 outline-ring",
                    )}
                    style={{ left: active[1] * cell, width: cell, height: cell }}
                  />
                </div>
              )}
              {shown && (
                <Tip
                  modules={modules}
                  values={values}
                  at={shown}
                  cell={cell}
                  visible={visibleArea(scrollRef.current, labelW, headH, side)}
                  change={change(shown)}
                  changeSource={changeSource}
                  compact={compact}
                />
              )}
            </div>
          </div>
        </div>
      </div>
      {!compact && (
        <div className="flex flex-col gap-2 text-xs text-muted-foreground lg:flex-row lg:items-start lg:justify-between">
          <p className="min-h-4 font-mono" aria-hidden>
            {shown ? (
              <StatusText
                modules={modules}
                values={values}
                at={shown}
                change={change(shown)}
                changeSource={changeSource}
              />
            ) : (
              "Hover or focus a cell. Rows use columns. Click or press Enter to list the links."
            )}
          </p>
          {footer}
        </div>
      )}
    </div>
  );
}

// ---- canvas -----------------------------------------------------------------------------

interface DrawInput {
  values: number[][];
  n: number;
  cell: number;
  max: number;
  flagged: ReadonlySet<number>;
  emphasis?: ReadonlySet<number> | null;
  changed?: ReadonlyMap<number, { before: number; after: number }> | null;
}

function drawGrid(ctx: CanvasRenderingContext2D, d: DrawInput) {
  const { values, n, cell, max, flagged, emphasis, changed } = d;
  const side = n * cell;
  const grain = token("--grain", "#1f4e8c");
  const against = token("--against", "#d55e00");
  const fg = token("--foreground", "#14181f");
  const card = token("--card", "#fafaf7");
  const gap = cell >= 6 ? 1 : 0;
  const inner = cell - gap;
  const off = gap / 2;
  const logMax = Math.log1p(Math.max(1, max));
  const alphaOf = (v: number) => 0.14 + 0.86 * (Math.log1p(v) / logMax);

  ctx.clearRect(0, 0, side, side);
  ctx.setLineDash([]);

  // A faint wash over the lower triangle, where links go against the grain.
  ctx.globalAlpha = 0.035;
  ctx.fillStyle = against;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, side);
  ctx.lineTo(side, side);
  ctx.closePath();
  ctx.fill();

  // Empty cells: a hairline square, where there is room for one.
  if (cell >= 7) {
    ctx.globalAlpha = 0.06;
    ctx.strokeStyle = fg;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const row = values[i]!;
      for (let j = 0; j < n; j++) {
        if (i === j || row[j]! > 0) continue;
        ctx.rect(j * cell + off + 0.5, i * cell + off + 0.5, inner - 1, inner - 1);
      }
    }
    ctx.stroke();
  }

  // The diagonal: a module and itself.
  ctx.globalAlpha = 0.09;
  ctx.fillStyle = fg;
  for (let i = 0; i < n; i++) ctx.fillRect(i * cell + off, i * cell + off, inner, inner);

  // Links: blue with the grain, vermilion against it; deeper for more links.
  const fill = (i: number, j: number, v: number) => {
    ctx.globalAlpha = alphaOf(v);
    ctx.fillRect(j * cell + off, i * cell + off, inner, inner);
  };
  ctx.fillStyle = grain;
  for (let i = 0; i < n; i++) {
    const row = values[i]!;
    for (let j = i + 1; j < n; j++) if (row[j]! > 0) fill(i, j, row[j]!);
  }
  ctx.fillStyle = against;
  for (let i = 1; i < n; i++) {
    const row = values[i]!;
    for (let j = 0; j < i; j++) if (row[j]! > 0) fill(i, j, row[j]!);
  }

  // The diagonal hatch line.
  ctx.globalAlpha = 0.25;
  ctx.strokeStyle = fg;
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(side, side);
  ctx.stroke();
  ctx.setLineDash([]);

  // One finding brought forward: dim the rest, then draw its cells again on top.
  if (emphasis && emphasis.size > 0) {
    ctx.globalAlpha = 0.62;
    ctx.fillStyle = card;
    ctx.fillRect(0, 0, side, side);
    for (const key of emphasis) {
      const i = Math.floor(key / n);
      const j = key % n;
      const v = values[i]?.[j] ?? 0;
      ctx.globalAlpha = 1;
      ctx.fillStyle = card;
      ctx.fillRect(j * cell + off, i * cell + off, inner, inner);
      if (v > 0 && i !== j) {
        ctx.fillStyle = i > j ? against : grain;
        fill(i, j, v);
      }
    }
  }

  // Cells of the top findings: a solid outline.
  ctx.globalAlpha = 1;
  ctx.strokeStyle = fg;
  for (const key of flagged) {
    const i = Math.floor(key / n);
    const j = key % n;
    const strong = emphasis?.has(key) ?? false;
    const lw = strong ? Math.min(2.4, Math.max(1.2, cell / 6)) : cell >= 10 ? 1.6 : 1;
    ctx.lineWidth = lw;
    ctx.strokeRect(j * cell + off + lw / 2, i * cell + off + lw / 2, inner - lw, inner - lw);
  }
  if (emphasis) {
    for (const key of emphasis) {
      if (flagged.has(key)) continue;
      const i = Math.floor(key / n);
      const j = key % n;
      const lw = Math.min(2.4, Math.max(1.2, cell / 6));
      ctx.lineWidth = lw;
      ctx.strokeRect(j * cell + off + lw / 2, i * cell + off + lw / 2, inner - lw, inner - lw);
    }
  }

  // Cells a stored change touches: a dashed inner outline.
  if (changed && changed.size > 0) {
    ctx.strokeStyle = fg;
    ctx.lineWidth = cell >= 10 ? 1.25 : 1;
    ctx.setLineDash(cell >= 10 ? [2, 1.5] : cell >= 6 ? [1.5, 1] : []);
    const inset = cell >= 10 ? 2.5 : cell >= 6 ? 1.5 : 0.5;
    for (const key of changed.keys()) {
      const i = Math.floor(key / n);
      const j = key % n;
      ctx.strokeRect(
        j * cell + off + inset,
        i * cell + off + inset,
        Math.max(1, inner - 2 * inset),
        Math.max(1, inner - 2 * inset),
      );
    }
    ctx.setLineDash([]);
  }
  ctx.globalAlpha = 1;
}

// ---- axes -------------------------------------------------------------------------------

const ColumnNumbers = memo(function ColumnNumbers({
  n,
  cell,
  headH,
  compact,
}: {
  n: number;
  cell: number;
  headH: number;
  compact: boolean;
}) {
  const font = compact ? 8 : Math.min(10, Math.max(8, cell * 0.6));
  const step = numberStep(cell, String(n).length, font);
  const items = [];
  for (let j = 0; j < n; j += step) {
    items.push(
      <span
        key={j}
        className="absolute text-center"
        style={{ left: j * cell + cell / 2 - 14, width: 28, bottom: compact ? 2 : 5 }}
      >
        {j + 1}
      </span>,
    );
  }
  return (
    <div
      aria-hidden
      className="relative font-mono leading-none text-muted-foreground tabular"
      style={{ height: headH, fontSize: font }}
    >
      {items}
    </div>
  );
});

function ColumnMark({ j, n, cell, headH }: { j: number; n: number; cell: number; headH: number }) {
  const wide = String(n).length * 7 + 6;
  return (
    <span
      aria-hidden
      className="absolute rounded-sm bg-foreground text-center font-mono text-[10px] leading-[14px] font-semibold text-background tabular"
      style={{ left: j * cell + cell / 2 - wide / 2, width: wide, top: headH - 17 }}
    >
      {j + 1}
    </span>
  );
}

const RowLabels = memo(function RowLabels({
  modules,
  cell,
  labelW,
  density,
}: {
  modules: ModuleInfo[];
  cell: number;
  labelW: number;
  density: Density;
}) {
  const n = modules.length;
  if (density === "names") {
    return (
      <div aria-hidden className="relative font-mono text-[11px] leading-none">
        {modules.map((m, i) => (
          <span
            key={m.id}
            title={m.path}
            className={cn(
              "absolute right-2 flex items-center justify-end gap-1 overflow-hidden whitespace-nowrap",
              m.presentAtEnd ? "text-muted-foreground" : "text-muted-foreground/70 italic",
            )}
            style={{ top: i * cell, height: cell, width: labelW - 8 }}
          >
            <span className="shrink-0 opacity-60 tabular">{pad2(i, n)}</span>
            <span className="min-w-0 truncate">{m.name}</span>
          </span>
        ))}
      </div>
    );
  }
  const font = 10;
  const step = Math.max(1, Math.ceil(12 / cell));
  const items = [];
  for (let i = 0; i < n; i += step) {
    items.push(
      <span
        key={i}
        className={cn(
          "absolute right-1.5 flex items-center",
          !modules[i]!.presentAtEnd && "italic opacity-70",
        )}
        style={{ top: i * cell + cell / 2 - 6, height: 12 }}
      >
        {i + 1}
      </span>,
    );
  }
  return (
    <div
      aria-hidden
      className="relative font-mono leading-none text-muted-foreground tabular"
      style={{ fontSize: font }}
    >
      {items}
    </div>
  );
});

function RowMark({
  m,
  i,
  n,
  cell,
  labelW,
  density,
}: {
  m: ModuleInfo;
  i: number;
  n: number;
  cell: number;
  labelW: number;
  density: Density;
}) {
  const h = Math.max(cell, 14);
  return (
    <span
      aria-hidden
      className="absolute right-0 flex items-center justify-end gap-1 bg-card pr-2 font-mono text-[11px] leading-none font-semibold text-foreground"
      style={{
        top: i * cell + cell / 2 - h / 2,
        height: h,
        width: density === "names" ? labelW : labelW,
      }}
    >
      {density === "names" ? (
        <>
          <span className="shrink-0 tabular opacity-60">{pad2(i, n)}</span>
          <span className={cn("truncate", !m.presentAtEnd && "italic")}>{m.name}</span>
        </>
      ) : (
        <span className="tabular">{i + 1}</span>
      )}
    </span>
  );
}

// ---- hover and focus text ---------------------------------------------------------------

/** The visible part of the cell area inside a scrolled panel; the whole area without one. */
function visibleArea(box: HTMLDivElement | null, labelW: number, headH: number, side: number) {
  if (!box || box.clientWidth === 0) return { left: 0, top: 0, right: side, bottom: side };
  return {
    left: Math.max(0, box.scrollLeft),
    top: Math.max(0, box.scrollTop),
    right: Math.min(side, box.scrollLeft + box.clientWidth - labelW),
    bottom: Math.min(side, box.scrollTop + box.clientHeight - headH),
  };
}

function countText(v: number) {
  return v === 0 ? "no links" : `${fmt(v)} ${v === 1 ? "link" : "links"}`;
}

function StatusText({
  modules,
  values,
  at: [i, j],
  change,
  changeSource,
}: {
  modules: ModuleInfo[];
  values: number[][];
  at: Cell;
  change?: { before: number; after: number };
  changeSource: string;
}) {
  const v = values[i]![j]!;
  if (i === j) {
    return (
      <>
        <span className="text-foreground">{modules[i]!.name}</span> · the module itself
      </>
    );
  }
  return (
    <>
      <span className="text-foreground">
        {modules[i]!.name} → {modules[j]!.name}
      </span>{" "}
      · {countText(v)}
      {v > 0 && (
        <>
          {" · "}
          <span className={i > j ? "text-accent" : "text-primary"}>
            {i > j ? "against the grain" : "with the grain"}
          </span>
        </>
      )}
      {change && (
        <>
          {" · "}
          {fmt(change.before)} → {fmt(change.after)} {changeSource}
        </>
      )}
    </>
  );
}

function Tip({
  modules,
  values,
  at,
  cell,
  visible,
  change,
  changeSource,
  compact,
}: {
  modules: ModuleInfo[];
  values: number[][];
  at: Cell;
  cell: number;
  /** The part of the cell area the reader can see, in cell-area pixels. */
  visible: { left: number; top: number; right: number; bottom: number };
  change?: { before: number; after: number };
  changeSource: string;
  compact: boolean;
}) {
  const [i, j] = at;
  const src = modules[i]!;
  const dst = modules[j]!;
  const v = values[i]![j]!;
  const width = compact ? 220 : 280;
  // Beside the cell, on whichever side has room in the visible part of the grid.
  const right = (j + 1) * cell + 10;
  const leftSide = j * cell - 10 - width;
  const fitsRight = right + width <= visible.right;
  const left = fitsRight || leftSide < visible.left ? right : leftSide;
  const below = i * cell + cell + 8;
  const above = i * cell - 86;
  const top = below + 80 > visible.bottom && above >= visible.top ? above : below;
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute z-40 flex flex-col gap-1 rounded-md border border-foreground/25 bg-popover px-2.5 py-2 text-xs text-popover-foreground"
      style={{
        left: Math.max(visible.left, Math.min(left, Math.max(visible.left, visible.right - width))),
        top,
        width,
      }}
    >
      <p className="font-mono font-semibold break-words">
        {i === j ? src.name : `${src.name} → ${dst.name}`}
      </p>
      <p className="text-muted-foreground">
        {i === j ? (
          "the module itself"
        ) : (
          <>
            <span className="font-mono text-foreground tabular">{countText(v)}</span>
            {v > 0 && (
              <span className={i > j ? "text-accent" : "text-primary"}>
                {" · "}
                {i > j ? "against the grain" : "with the grain"}
              </span>
            )}
          </>
        )}
      </p>
      {change && (
        <p className="font-mono text-muted-foreground tabular">
          {fmt(change.before)} → {fmt(change.after)} {changeSource}
        </p>
      )}
      {!compact && (
        <p className="font-mono text-[10px] leading-snug break-all text-muted-foreground">
          {i === j ? src.path : `${src.path} → ${dst.path}`}
        </p>
      )}
      {(!src.presentAtEnd || !dst.presentAtEnd) && (
        <p className="text-[10px] text-muted-foreground italic">
          {[src, dst]
            .filter((m, k) => !m.presentAtEnd && (k === 0 || i !== j))
            .map((m) => m.name)
            .join(" and ")}{" "}
          {!src.presentAtEnd && !dst.presentAtEnd && i !== j ? "exist" : "exists"} only at the
          before date
        </p>
      )}
    </div>
  );
}
