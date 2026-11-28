// The structure grid drawn on a canvas (spec.md §10.2 screen 2, §10.5). Reused by the
// before-and-after screen and by "try the fix", so the props below are a contract.
import { interpolateCividis } from "d3-scale-chromatic";
import { scaleLog } from "d3-scale";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { againstGrain, cellKey } from "./cells";

export interface MatrixCell {
  src: string;
  dst: string;
  count: number;
}

export interface MatrixProps {
  order: string[];
  cells: MatrixCell[];
  /** Node id to the text on the axes. */
  labels: Record<string, string>;
  /** Cell keys "<src>~<dst>" to emphasise. */
  highlight?: Set<string>;
  /** Cells a change touched, drawn with a change marker. */
  changed?: Map<string, { before: number; after: number }>;
  selected?: string;
  onSelect?: (cellKey: string) => void;
  /** Modules whose axis labels are emphasised, such as those of the open finding. */
  emphasis?: Set<string>;
  /** Shown when an axis label is hovered or focused, such as the module's description. */
  labelTip?: (nodeId: string) => ReactNode;
}

const MIN_CELL = 8;
const MAX_CELL = 40;
// Room around the cells so rings on the outer rows and columns are not clipped.
const PAD = 6;

// Read once from the tokens so the canvas follows the same palette as the page.
function token(name: string, fallback: string): string {
  if (typeof document === "undefined") return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

export function MatrixCanvas({
  order,
  cells,
  labels,
  highlight,
  changed,
  selected,
  onSelect,
  emphasis,
  labelTip,
}: MatrixProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(960);
  const [hover, setHover] = useState<{ i: number; j: number; x: number; y: number } | null>(null);
  const [tipFor, setTipFor] = useState<{ id: string; x: number; y: number } | null>(null);

  // Fit the grid to its column: 75 modules still fit at 1440 wide without scrolling.
  useLayoutEffect(() => {
    const element = wrapRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.floor(entry.contentRect.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Narrow screens give the cells more room by trimming the label gutters.
  const narrow = width < 600;
  const ROW_LABEL = narrow ? 84 : 136;
  const COL_LABEL = narrow ? 84 : 112;
  const n = order.length;
  const cell = Math.max(MIN_CELL, Math.min(MAX_CELL, Math.floor((width - ROW_LABEL) / n)));
  const side = cell * n;
  const labelFont = Math.max(10, Math.min(13, Math.round(cell * 0.62)));

  const index = useMemo(() => new Map(order.map((id, i) => [id, i])), [order]);
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of cells) map.set(cellKey(c.src, c.dst), c.count);
    return map;
  }, [cells]);

  // Redraw only when what is drawn changes, never on hover.
  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext?.("2d");
    if (!canvas || !context) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = (side + 2 * PAD) * ratio;
    canvas.height = (side + 2 * PAD) * ratio;
    context.setTransform(ratio, 0, 0, ratio, PAD * ratio, PAD * ratio);
    context.clearRect(-PAD, -PAD, side + 2 * PAD, side + 2 * PAD);

    const empty = token("--shell", "#f4f5f7");
    const hairline = token("--hairline", "#e3e6ea");
    const against = token("--against-decision", "#d55e00");
    const ink = token("--ink", "#000000");
    const max = Math.max(1, ...cells.map((c) => c.count));
    // Few links read as pale yellow, many as deep navy: cividis on a log scale.
    const tone = scaleLog()
      .domain([1, Math.max(2, max)])
      .range([0.92, 0.04])
      .clamp(true);
    const gap = cell >= 12 ? 1 : 0.5;

    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const x = j * cell;
        const y = i * cell;
        if (i === j) {
          context.fillStyle = "#ffffff";
          context.fillRect(x, y, cell - gap, cell - gap);
          context.strokeStyle = hairline;
          context.lineWidth = 1;
          context.strokeRect(x + 0.5, y + 0.5, cell - gap - 1, cell - gap - 1);
          continue;
        }
        const count = counts.get(cellKey(order[i]!, order[j]!)) ?? 0;
        context.fillStyle = count > 0 ? interpolateCividis(tone(count)) : empty;
        context.fillRect(x, y, cell - gap, cell - gap);
      }
    }

    // Against the grain: a vermilion outline, the one place vermilion appears here.
    const outline = cell >= 14 ? 2 : 1.5;
    context.strokeStyle = against;
    context.lineWidth = outline;
    for (const c of cells) {
      const i = index.get(c.src);
      const j = index.get(c.dst);
      if (i === undefined || j === undefined || c.count <= 0) continue;
      if (!againstGrain(order, c.src, c.dst)) continue;
      const inset = outline / 2;
      context.strokeRect(
        j * cell + inset,
        i * cell + inset,
        cell - gap - outline,
        cell - gap - outline,
      );
    }

    // Changed cells: emptied ones lose their fill and get a dashed ink frame; the rest
    // get an ink corner mark.
    for (const [key, change] of changed ?? []) {
      const [src, dst] = key.split("~");
      const i = index.get(src ?? "");
      const j = index.get(dst ?? "");
      if (i === undefined || j === undefined) continue;
      const x = j * cell;
      const y = i * cell;
      if (change.after === 0) {
        context.fillStyle = "#ffffff";
        context.fillRect(x, y, cell - gap, cell - gap);
        context.setLineDash([3, 2]);
        context.strokeStyle = ink;
        context.lineWidth = 1.25;
        context.strokeRect(x + 1, y + 1, cell - gap - 2, cell - gap - 2);
        context.setLineDash([]);
      } else {
        const mark = Math.max(4, cell * 0.35);
        context.fillStyle = ink;
        context.beginPath();
        context.moveTo(x + cell - gap - mark, y);
        context.lineTo(x + cell - gap, y);
        context.lineTo(x + cell - gap, y + mark);
        context.closePath();
        context.fill();
      }
    }

    // Emphasised cells: an ink ring just outside, then the selected cell on top.
    // The finding's ring sits just outside its cells; the selection ring sits further
    // out behind a white gap, so neither covers a cell's own vermilion outline.
    const ring = (key: string, selectedRing: boolean) => {
      const [src, dst] = key.split("~");
      const i = index.get(src ?? "");
      const j = index.get(dst ?? "");
      if (i === undefined || j === undefined) return;
      const x = j * cell;
      const y = i * cell;
      const size = cell - gap;
      if (selectedRing) {
        context.strokeStyle = "#ffffff";
        context.lineWidth = 2;
        context.strokeRect(x - 2, y - 2, size + 4, size + 4);
        context.strokeStyle = ink;
        context.lineWidth = 2;
        context.strokeRect(x - 4, y - 4, size + 8, size + 8);
      } else {
        context.strokeStyle = ink;
        context.lineWidth = 2;
        context.strokeRect(x - 1, y - 1, size + 2, size + 2);
      }
    };
    for (const key of highlight ?? []) ring(key, false);
    if (selected) ring(selected, true);
  }, [cells, counts, order, index, n, cell, side, highlight, changed, selected]);

  const cellAt = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const j = Math.floor((event.clientX - rect.left - PAD) / cell);
    const i = Math.floor((event.clientY - rect.top - PAD) / cell);
    if (i < 0 || j < 0 || i >= n || j >= n) return null;
    return { i, j, x: event.clientX - rect.left - PAD, y: event.clientY - rect.top - PAD };
  };

  const hovered = hover && {
    src: order[hover.i]!,
    dst: order[hover.j]!,
    count: counts.get(cellKey(order[hover.i]!, order[hover.j]!)) ?? 0,
    change: changed?.get(cellKey(order[hover.i]!, order[hover.j]!)),
  };
  const name = (id: string) => labels[id] ?? id;
  const isLit = (id: string, axis: "row" | "col") =>
    emphasis?.has(id) ||
    (hover && (axis === "row" ? order[hover.i] === id : order[hover.j] === id));

  const showTip = (id: string, element: HTMLElement) => {
    if (!labelTip || !wrapRef.current) return;
    const box = element.getBoundingClientRect();
    const wrap = wrapRef.current.getBoundingClientRect();
    setTipFor({ id, x: box.left - wrap.left, y: box.bottom - wrap.top + 6 });
  };

  return (
    <div className="matrix" ref={wrapRef}>
      <div
        className="matrix__stage"
        style={{ width: ROW_LABEL + side, height: COL_LABEL + side, fontSize: labelFont }}
      >
        {order.map((id, j) => (
          <button
            key={`c-${id}`}
            type="button"
            className={`matrix__col${isLit(id, "col") ? " is-lit" : ""}`}
            style={{ left: ROW_LABEL + j * cell, width: cell, height: COL_LABEL }}
            onMouseEnter={(event) => showTip(id, event.currentTarget)}
            onMouseLeave={() => setTipFor(null)}
            onFocus={(event) => showTip(id, event.currentTarget)}
            onBlur={() => setTipFor(null)}
            onClick={() => onSelect?.(cellKey(id, id))}
            aria-label={`Module ${name(id)}`}
          >
            <span>{name(id)}</span>
          </button>
        ))}
        {order.map((id, i) => (
          <button
            key={`r-${id}`}
            type="button"
            className={`matrix__row${isLit(id, "row") ? " is-lit" : ""}`}
            style={{ top: COL_LABEL + i * cell, width: ROW_LABEL, height: cell }}
            onMouseEnter={(event) => showTip(id, event.currentTarget)}
            onMouseLeave={() => setTipFor(null)}
            onFocus={(event) => showTip(id, event.currentTarget)}
            onBlur={() => setTipFor(null)}
            onClick={() => onSelect?.(cellKey(id, id))}
            aria-label={`Module ${name(id)}`}
          >
            {name(id)}
          </button>
        ))}
        <canvas
          ref={canvasRef}
          className="matrix__canvas"
          style={{
            left: ROW_LABEL - PAD,
            top: COL_LABEL - PAD,
            width: side + 2 * PAD,
            height: side + 2 * PAD,
          }}
          role="img"
          aria-label={`Grid of ${n} modules. Each row uses the modules in its columns. Use the list of cells against the grain to reach them by keyboard.`}
          onMouseMove={(event) => setHover(cellAt(event))}
          onMouseLeave={() => setHover(null)}
          onClick={(event) => {
            const at = cellAt(event);
            if (at) onSelect?.(cellKey(order[at.i]!, order[at.j]!));
          }}
        />
        {hovered && hover && hover.i !== hover.j && (
          <div
            className="matrix__tip"
            style={{
              left: ROW_LABEL + Math.min(hover.x + 14, side - 220),
              top: COL_LABEL + hover.y + 16,
            }}
            role="presentation"
          >
            <strong>{name(hovered.src)}</strong> uses <strong>{name(hovered.dst)}</strong>
            <span className="matrix__tip-count">
              {hovered.change
                ? `${hovered.change.before} to ${hovered.change.after} links`
                : hovered.count === 0
                  ? "no links"
                  : `${hovered.count} ${hovered.count === 1 ? "link" : "links"}`}
              {hovered.count > 0 && againstGrain(order, hovered.src, hovered.dst) && (
                <span className="matrix__tip-grain"> · against the grain</span>
              )}
            </span>
          </div>
        )}
        {tipFor && labelTip && (
          <div
            className="matrix__label-tip"
            style={{ left: Math.max(0, tipFor.x), top: tipFor.y }}
            role="tooltip"
          >
            <strong>{name(tipFor.id)}</strong>
            {labelTip(tipFor.id)}
          </div>
        )}
      </div>
    </div>
  );
}
