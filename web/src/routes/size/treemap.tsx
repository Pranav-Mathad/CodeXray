// Where the code mass is (spec.md §10.2 screen 6): one rectangle per file, grouped by module,
// area is lines of code and colour the share of lines that arrived after the comparison date.
// Drawn on canvas with d3-hierarchy; the positions depend only on the stored sizes.
import { type HierarchyRectangularNode, hierarchy, treemap } from "d3-hierarchy";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fmt, pct } from "../../cx/meta";
import { shareColor } from "./scale";
import type { SizeNode } from "./tree";

const HEADER = 18;

function token(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function SizeTreemap({
  tree,
  selected,
  onModule,
  sponsor,
}: {
  tree: SizeNode;
  selected: string | null;
  onModule: (id: string) => void;
  sponsor: string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(960);
  const [hover, setHover] = useState<{
    node: HierarchyRectangularNode<SizeNode>;
    x: number;
    y: number;
  } | null>(null);
  const height = width < 640 ? 420 : 560;

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.max(200, Math.floor(entry.contentRect.width)));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const root = useMemo(() => {
    const h = hierarchy(tree, (d) => d.children)
      .sum((d) => (d.children.length === 0 ? d.value : 0))
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0) || byText(a.data.id, b.data.id));
    return treemap<SizeNode>()
      .size([width, height])
      .paddingOuter(2)
      .paddingTop((d) => (d.depth === 1 ? HEADER : 0))
      .paddingInner(1)
      .round(true)(h);
  }, [tree, width, height]);

  const modules = useMemo(() => root.children ?? [], [root]);
  const leaves = useMemo(() => root.leaves(), [root]);

  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext?.("2d");
    if (!el || !ctx) return;
    const ratio = window.devicePixelRatio || 1;
    el.width = width * ratio;
    el.height = height * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const card = token("--card", "#fafaf7");
    const fg = token("--foreground", "#14181f");
    const muted = token("--muted", "#e6e8e2");
    const border = token("--muted-foreground", "#5a616d");

    for (const leaf of leaves) {
      const share = leaf.data.share;
      ctx.fillStyle = share === null ? muted : shareColor(share);
      ctx.fillRect(leaf.x0, leaf.y0, leaf.x1 - leaf.x0, leaf.y1 - leaf.y0);
    }
    ctx.font = "600 11px 'Instrument Sans Variable', system-ui, sans-serif";
    for (const m of modules) {
      const w = m.x1 - m.x0;
      const h = m.y1 - m.y0;
      if (m.children) {
        ctx.fillStyle = card;
        ctx.fillRect(m.x0, m.y0, w, Math.min(HEADER - 1, h));
      }
      const isSel = m.data.id === selected;
      ctx.strokeStyle = isSel ? fg : border;
      ctx.lineWidth = isSel ? 2.5 : 1;
      ctx.strokeRect(m.x0 + 0.5, m.y0 + 0.5, w - 1, h - 1);
      const text = m.data.label;
      if (m.children && ctx.measureText(text).width + 10 < w) {
        ctx.fillStyle = fg;
        ctx.fillText(text, m.x0 + 5, m.y0 + 13);
      }
    }
  }, [leaves, modules, width, height, selected]);

  const nodeAt = (x: number, y: number) =>
    leaves.find((l) => x >= l.x0 && x < l.x1 && y >= l.y0 && y < l.y1) ??
    modules.find((m) => x >= m.x0 && x < m.x1 && y >= m.y0 && y < m.y1);
  const moduleOf = (n: HierarchyRectangularNode<SizeNode>) =>
    n.ancestors().find((a) => a.depth === 1) ?? null;
  const point = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const hovered = hover?.node;
  const hoveredModule = hovered ? moduleOf(hovered) : null;

  return (
    <div ref={wrap} className="relative w-full">
      <canvas
        ref={canvas}
        className="block cursor-pointer rounded-md"
        style={{ width, height }}
        role="img"
        aria-label="Treemap of modules and files by lines of code. The table below lists the same module numbers and selects a module."
        onMouseMove={(e) => {
          const p = point(e);
          const node = nodeAt(p.x, p.y);
          setHover(node ? { node, ...p } : null);
        }}
        onMouseLeave={() => setHover(null)}
        onClick={(e) => {
          const p = point(e);
          const node = nodeAt(p.x, p.y);
          const m = node && moduleOf(node);
          if (m) onModule(m.data.id);
        }}
      />
      {hovered && hover && (
        <div
          role="presentation"
          className="pointer-events-none absolute z-10 flex max-w-[280px] flex-col gap-0.5 rounded-md border bg-popover px-2.5 py-2 text-xs"
          style={{
            left: Math.max(0, Math.min(hover.x + 14, width - 290)),
            top: Math.min(hover.y + 16, height - 80),
          }}
        >
          <span className="font-mono text-[11px] [overflow-wrap:anywhere]">
            {hovered.data.label}
          </span>
          {hoveredModule && hoveredModule !== hovered && (
            <span className="text-muted-foreground">in {hoveredModule.data.label}</span>
          )}
          <span className="font-mono tabular">
            {fmt(hovered.value ?? 0)} lines
            {hovered.data.share !== null && ` · ${pct(hovered.data.share, 0)} after ${sponsor}`}
          </span>
        </div>
      )}
    </div>
  );
}
