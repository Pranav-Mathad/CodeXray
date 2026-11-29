// Where the code mass is (spec.md §10.2 screen 6): area is lines of code, colour is the
// share of lines whose last change came after 1 March 2025, on cividis.
import { type HierarchyRectangularNode, hierarchy, treemap } from "d3-hierarchy";
import { interpolateCividis } from "d3-scale-chromatic";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { formatSponsorDate } from "../../components/Shell";
import type { NodeStats } from "../../contracts/generated";
import type { TreeNode } from "./tree";

interface Props {
  tree: TreeNode;
  stats: Map<string, NodeStats>;
  selected?: string;
  onModule: (moduleId: string) => void;
  /** The sponsor date from the bundle (ISO), or null when it has none. */
  sponsor: string | null;
}

const HEIGHT = 520;
const HEADER = 20;

const shareColour = (share: number) => interpolateCividis(Math.max(0, Math.min(1, share)));

export function Treemap({ tree, stats, selected, onModule, sponsor }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(800);
  const [hover, setHover] = useState<{
    node: HierarchyRectangularNode<TreeNode>;
    x: number;
    y: number;
  } | null>(null);

  useLayoutEffect(() => {
    const element = wrap.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(
      ([entry]) => entry && setWidth(Math.floor(entry.contentRect.width)),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const root = useMemo(() => {
    const h = hierarchy(tree, (d) => d.children)
      .sum((d) => (d.children.length === 0 ? d.value : 0))
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0) || a.data.id.localeCompare(b.data.id));
    return treemap<TreeNode>()
      .size([width, HEIGHT])
      .paddingOuter(2)
      .paddingTop((d) => (d.depth === 1 ? HEADER : 0))
      .paddingInner(1)
      .round(true)(h);
  }, [tree, width]);

  const modules = root.children ?? [];
  const leaves = root.leaves();

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext?.("2d");
    if (!element || !context) return;
    const ratio = window.devicePixelRatio || 1;
    element.width = width * ratio;
    element.height = HEIGHT * ratio;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, HEIGHT);

    for (const leaf of leaves) {
      const share = stats.get(leaf.data.id)?.share_after_2025_03 ?? 0;
      context.fillStyle = shareColour(share);
      context.fillRect(leaf.x0, leaf.y0, leaf.x1 - leaf.x0, leaf.y1 - leaf.y0);
    }
    for (const module of modules) {
      const w = module.x1 - module.x0;
      context.fillStyle = "#f4f5f7";
      context.fillRect(module.x0, module.y0, w, HEADER - 1);
      context.strokeStyle = module.data.id === selected ? "#000000" : "#5b636d";
      context.lineWidth = module.data.id === selected ? 3 : 1.5;
      context.strokeRect(module.x0 + 0.75, module.y0 + 0.75, w - 1.5, module.y1 - module.y0 - 1.5);
      // A label only where it fits.
      context.font = "600 12px 'Hanken Grotesk Variable', system-ui, sans-serif";
      const text = module.data.label;
      if (context.measureText(text).width + 12 < w) {
        context.fillStyle = "#000000";
        context.fillText(text, module.x0 + 6, module.y0 + 14);
      }
    }
  }, [leaves, modules, stats, width, selected]);

  const nodeAt = (x: number, y: number) =>
    leaves.find((l) => x >= l.x0 && x < l.x1 && y >= l.y0 && y < l.y1) ??
    modules.find((m) => x >= m.x0 && x < m.x1 && y >= m.y0 && y < m.y1);

  const point = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const moduleOf = (node: HierarchyRectangularNode<TreeNode>) =>
    node.ancestors().find((a) => a.depth === 1) ?? null;

  const hovered = hover?.node;
  const share = hovered ? stats.get(hovered.data.id)?.share_after_2025_03 : undefined;

  return (
    <div className="treemap" ref={wrap}>
      <canvas
        ref={canvas}
        className="treemap__canvas"
        style={{ width, height: HEIGHT }}
        role="img"
        aria-label="Treemap of modules and files by lines of code. The table below lists the same numbers."
        onMouseMove={(event) => {
          const p = point(event);
          const node = nodeAt(p.x, p.y);
          setHover(node ? { node, ...p } : null);
        }}
        onMouseLeave={() => setHover(null)}
        onClick={(event) => {
          const p = point(event);
          const node = nodeAt(p.x, p.y);
          const module = node && moduleOf(node);
          if (module) onModule(module.data.id);
        }}
      />
      {hovered && hover && (
        <div
          className="treemap__tip"
          style={{
            left: Math.min(hover.x + 14, width - 260),
            top: Math.min(hover.y + 16, HEIGHT - 70),
          }}
          role="presentation"
        >
          <span className="mono">{hovered.data.label}</span>
          <span>
            {(hovered.value ?? 0).toLocaleString("en-US")} lines
            {share !== undefined &&
              ` · ${Math.round(share * 100)}% changed after ${formatSponsorDate(sponsor)}`}
          </span>
        </div>
      )}
    </div>
  );
}

export function TreemapLegend({ sponsor }: { sponsor: string | null }) {
  return (
    <div className="treemap-legend">
      <span>Area: lines of code.</span>
      <span className="treemap-legend__scale">
        0%
        <span className="treemap-legend__ramp" aria-hidden="true" />
        100%
      </span>
      <span>
        Colour: the share of lines whose last change came after {formatSponsorDate(sponsor)}
        {sponsor && ` (${sponsor})`}. The last change to a line is not always who first wrote it.
      </span>
    </div>
  );
}
