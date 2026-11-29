// Boxes and arrows for only the modules of one finding (spec.md §10.2 screen 3). Positions
// are the ones stored in the bundle's layouts.json when it was built (§10.4); nothing is
// laid out here. The stored layout runs left to right; it is drawn turned a quarter, top to
// bottom, and stretched to the panel, so the picture is the same on every visit.
import { cellKey } from "../../cx/grid";
import type { Finding, RepoBundle } from "../../cx/types";

const W = 360;
const BOX_H = 26;
const PAD_Y = 22;
/** Height per stored layer, within limits, so close layers never overlap. */
const ROW = 72;

interface Box {
  id: string;
  label: string;
  path: string;
  x: number;
  y: number;
  w: number;
  core: boolean;
}

interface Arrow {
  src: string;
  dst: string;
  count: number;
  against: boolean;
  /** A link between two of the finding's own modules. */
  hot: boolean;
}

/** The boxes and arrows for a finding, or null when the bundle holds no layout for it. */
export function closeupPicture(repo: RepoBundle, finding: Finding) {
  const layout = finding.layout;
  if (!layout || layout.length === 0) return null;
  const byId = new Map(repo.modules.map((m) => [m.id, m]));
  const core = new Set(finding.modules);

  // Turned a quarter: the stored x runs down the panel, the stored y across it.
  const xs = layout.map((p) => p.x);
  const ys = layout.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const layers = new Set(xs).size;
  const H = Math.min(600, Math.max(150, layers * ROW));

  const boxes: Box[] = layout.map((p) => {
    const m = byId.get(p.nodeId);
    const label = m?.name ?? p.nodeId.replace(/^M:/, "");
    const w = Math.min(124, Math.max(64, label.length * 6.4 + 16));
    return {
      id: p.nodeId,
      label: label.length > 18 ? `…${label.slice(-17)}` : label,
      path: m?.path ?? p.nodeId,
      w,
      x: maxY === minY ? W / 2 : 66 + ((p.y - minY) / (maxY - minY)) * (W - 132),
      y:
        maxX === minX
          ? H / 2
          : PAD_Y + BOX_H / 2 + ((p.x - minX) / (maxX - minX)) * (H - 2 * PAD_Y - BOX_H),
      core: core.has(p.nodeId),
    };
  });

  const ids = new Set(boxes.map((b) => b.id));
  const hotCells = new Set(finding.cells.map(([s, d]) => cellKey(s, d)));
  const arrows: Arrow[] = Object.values(repo.cellLinks)
    // Links between two neighbours are left out: they say nothing about this finding and
    // crowd a picture this narrow.
    .filter(
      (c) =>
        ids.has(c.src) && ids.has(c.dst) && c.count > 0 && (core.has(c.src) || core.has(c.dst)),
    )
    .map((c) => ({
      src: c.src,
      dst: c.dst,
      count: c.count,
      against: (byId.get(c.src)?.index ?? -1) > (byId.get(c.dst)?.index ?? -1),
      // With no link between the finding's own modules, its links to neighbours lead.
      hot:
        hotCells.size > 0
          ? hotCells.has(cellKey(c.src, c.dst))
          : core.has(c.src) || core.has(c.dst),
    }))
    // Faded links first, so the finding's own links are drawn on top.
    .sort(
      (a, b) =>
        Number(a.hot) - Number(b.hot) || cellKey(a.src, a.dst).localeCompare(cellKey(b.src, b.dst)),
    );
  return { boxes, arrows, H };
}

/** Where the segment from the centre of `a` towards `b` leaves the box of `a`. */
function edgePoint(a: Box, dx: number, dy: number, gap: number) {
  const hw = a.w / 2 + gap;
  const hh = BOX_H / 2 + gap;
  const t = Math.min(
    dx === 0 ? Infinity : hw / Math.abs(dx),
    dy === 0 ? Infinity : hh / Math.abs(dy),
  );
  return { x: a.x + dx * t, y: a.y + dy * t };
}

export function Closeup({ repo, finding }: { repo: RepoBundle; finding: Finding }) {
  const picture = closeupPicture(repo, finding);
  if (!picture) {
    return (
      <p className="py-6 text-sm leading-relaxed text-muted-foreground">
        The bundle holds no stored layout for this finding, so no close-up is drawn.
      </p>
    );
  }
  const { boxes, arrows, H } = picture;
  const at = new Map(boxes.map((b) => [b.id, b]));
  const pairs = new Set(arrows.map((a) => cellKey(a.src, a.dst)));
  const max = Math.max(1, ...arrows.map((a) => a.count));
  const partners =
    finding.type === "hidden_partners" ? boxes.filter((b) => b.core).slice(0, 2) : [];

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="h-auto w-full"
      role="img"
      aria-label={`Close-up of ${boxes.map((b) => b.label).join(", ")}: ${arrows.length} links between them`}
    >
      <defs>
        <marker
          id="cx-closeup-ah"
          viewBox="0 0 8 8"
          refX="7"
          refY="4"
          markerUnits="userSpaceOnUse"
          markerWidth="8"
          markerHeight="8"
          orient="auto-start-reverse"
        >
          <path d="M0,0 L8,4 L0,8 z" fill="context-stroke" />
        </marker>
      </defs>
      {arrows.map((e) => {
        const p = at.get(e.src)!;
        const q = at.get(e.dst)!;
        const dx = q.x - p.x;
        const dy = q.y - p.y;
        const len = Math.hypot(dx, dy) || 1;
        // Two links between the same pair run side by side.
        const off = pairs.has(cellKey(e.dst, e.src)) ? 5 : 0;
        const nx = (-dy / len) * off;
        const ny = (dx / len) * off;
        const s = edgePoint(p, dx, dy, 1);
        const t = edgePoint(q, -dx, -dy, 3);
        const sx = s.x + nx;
        const sy = s.y + ny;
        const ex = t.x + nx;
        const ey = t.y + ny;
        const width = 0.8 + 3.2 * (Math.log1p(e.count) / Math.log1p(max));
        const stroke = e.against ? "var(--against)" : "var(--grain)";
        const lx = (sx + ex) / 2 + (off ? nx * 1.8 : (-dy / len) * 8);
        const ly = (sy + ey) / 2 + (off ? ny * 1.8 : (dx / len) * 8) + 3;
        return (
          <g key={cellKey(e.src, e.dst)} opacity={e.hot ? 1 : 0.35}>
            <title>{`${at.get(e.src)!.label} uses ${at.get(e.dst)!.label}: ${e.count} ${e.count === 1 ? "link" : "links"}, ${e.against ? "against" : "with"} the grain`}</title>
            <line
              x1={sx}
              y1={sy}
              x2={ex}
              y2={ey}
              stroke={stroke}
              strokeWidth={width}
              markerEnd="url(#cx-closeup-ah)"
            />
            <text
              x={lx}
              y={ly}
              textAnchor="middle"
              fontSize={10}
              className="fill-foreground font-mono"
              fontWeight={e.hot ? 700 : 400}
              paintOrder="stroke"
              stroke="var(--card)"
              strokeWidth={3}
            >
              {e.count}
            </text>
          </g>
        );
      })}
      {partners.length === 2 && (
        <line
          x1={partners[0]!.x}
          y1={partners[0]!.y}
          x2={partners[1]!.x}
          y2={partners[1]!.y}
          stroke="var(--foreground)"
          strokeDasharray="4 3"
          strokeOpacity={0.6}
        />
      )}
      {boxes.map((b) => (
        <g key={b.id}>
          <title>{b.path}</title>
          <rect
            x={b.x - b.w / 2}
            y={b.y - BOX_H / 2}
            width={b.w}
            height={BOX_H}
            rx={4}
            fill={b.core ? "var(--ink)" : "var(--card)"}
            stroke="var(--foreground)"
            strokeOpacity={b.core ? 1 : 0.25}
          />
          <text
            x={b.x}
            y={b.y + 3.5}
            textAnchor="middle"
            fontSize={10.5}
            className="font-mono"
            fill={b.core ? "var(--ink-foreground)" : "var(--foreground)"}
          >
            {b.label}
          </text>
        </g>
      ))}
    </svg>
  );
}

/** The key to the close-up's colours and shapes. */
export function CloseupLegend({ partners }: { partners: boolean }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] text-muted-foreground">
      <li className="flex items-center gap-1.5">
        <span className="inline-block h-3 w-5 rounded-[3px] bg-ink" aria-hidden />
        this finding
      </li>
      <li className="flex items-center gap-1.5">
        <span
          className="inline-block h-3 w-5 rounded-[3px] border border-foreground/25 bg-card"
          aria-hidden
        />
        neighbour
      </li>
      <li className="flex items-center gap-1.5">
        <span className="inline-block h-0.5 w-5 bg-grain" aria-hidden />
        with the grain
      </li>
      <li className="flex items-center gap-1.5">
        <span className="inline-block h-0.5 w-5 bg-against" aria-hidden />
        against the grain
      </li>
      {partners && (
        <li className="flex items-center gap-1.5">
          <span
            className="inline-block w-5 border-t border-dashed border-foreground/60"
            aria-hidden
          />
          changed together, no link
        </li>
      )}
    </ul>
  );
}
