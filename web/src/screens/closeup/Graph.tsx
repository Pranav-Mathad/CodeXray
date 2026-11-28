// Boxes and arrows for the modules of one finding (spec.md §10.2 screen 3), drawn with
// Cytoscape from positions computed at build time: no physics, nothing moves (§10.4).
// Cytoscape loads only when this screen opens, so the main bundle does not carry it.
import type { Core, ElementDefinition } from "cytoscape";
import { useEffect, useRef, useState } from "react";

export interface GraphNode {
  id: string;
  label: string;
  x: number;
  y: number;
  /** A module of the finding's own targets, drawn with an ink border. */
  primary: boolean;
}

export interface GraphEdge {
  id: string;
  src: string;
  dst: string;
  count: number;
  /** Source later than target in the module order: drawn in vermilion. */
  against: boolean;
}

interface Props {
  nodes: GraphNode[];
  edges: GraphEdge[];
  selectedEdge?: string;
  selectedNode?: string;
  onEdge: (edge: GraphEdge) => void;
  onNode: (id: string) => void;
}

function token(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

export function Graph({ nodes, edges, selectedEdge, selectedNode, onEdge, onNode }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const cy = useRef<Core | null>(null);
  const handlers = useRef({ onEdge, onNode });
  handlers.current = { onEdge, onNode };
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let cancelled = false;
    let observer: ResizeObserver | null = null;
    import("cytoscape").then(
      ({ default: cytoscape }) => {
        if (cancelled) return;
        const ink = token("--ink", "#000000");
        const against = token("--against-decision", "#d55e00");
        const muted = "#69727c";
        const max = Math.max(1, ...edges.map((e) => e.count));
        const elements: ElementDefinition[] = [
          ...nodes.map((n) => ({
            data: { id: n.id, label: n.label, w: Math.max(88, n.label.length * 9 + 36) },
            position: { x: n.x, y: n.y },
            classes: n.primary ? "primary" : "",
          })),
          ...edges.map((e) => ({
            data: {
              id: e.id,
              source: e.src,
              target: e.dst,
              label: `${e.count}`,
              width: 1.5 + 4.5 * (Math.log(e.count + 1) / Math.log(max + 1)),
            },
            classes: e.against ? "against" : "",
          })),
        ];
        const instance = cytoscape({
          container: element,
          elements,
          layout: { name: "preset", fit: true, padding: 48 },
          autoungrabify: true,
          userZoomingEnabled: false,
          userPanningEnabled: false,
          boxSelectionEnabled: false,
          minZoom: 0.3,
          // A close-up of two modules should not fill the screen with two giant boxes.
          maxZoom: 1.4,
          style: [
            {
              selector: "node",
              style: {
                shape: "round-rectangle",
                width: "data(w)",
                height: 40,
                "background-color": "#ffffff",
                "border-width": 1,
                "border-color": "#cbd0d6",
                label: "data(label)",
                "text-valign": "center",
                "text-halign": "center",
                "font-family": "Hanken Grotesk Variable, system-ui, sans-serif",
                "font-size": 14,
                "font-weight": 600,
                color: ink,
              },
            },
            { selector: "node.primary", style: { "border-width": 2, "border-color": ink } },
            {
              selector: "edge",
              style: {
                "curve-style": "bezier",
                width: "data(width)",
                "line-color": muted,
                "target-arrow-color": muted,
                "target-arrow-shape": "triangle",
                "arrow-scale": 1.1,
                label: "data(label)",
                "font-family": "Hanken Grotesk Variable, system-ui, sans-serif",
                "font-size": 12,
                "font-weight": 600,
                color: ink,
                "text-background-color": "#ffffff",
                "text-background-opacity": 1,
                "text-background-padding": "3px",
              },
            },
            {
              selector: "edge.against",
              style: { "line-color": against, "target-arrow-color": against, color: against },
            },
            {
              selector: ".is-selected",
              style: { "overlay-color": ink, "overlay-opacity": 0.12, "overlay-padding": 6 },
            },
          ],
        });
        instance.on("tap", "edge", (event) => {
          const edge = edges.find((e) => e.id === event.target.id());
          if (edge) handlers.current.onEdge(edge);
        });
        instance.on("tap", "node", (event) => handlers.current.onNode(event.target.id()));
        cy.current = instance;
        // Measure the box once it is laid out, and again whenever it changes size.
        const refit = () => {
          instance.resize();
          instance.fit(undefined, 48);
        };
        requestAnimationFrame(refit);
        if (typeof ResizeObserver !== "undefined") {
          observer = new ResizeObserver(() => refit());
          observer.observe(element);
        }
      },
      () => !cancelled && setFailed(true),
    );
    return () => {
      cancelled = true;
      observer?.disconnect();
      cy.current?.destroy();
      cy.current = null;
    };
  }, [nodes, edges]);

  // Selection is a style class only; positions never change.
  useEffect(() => {
    const instance = cy.current;
    if (!instance) return;
    instance.elements().removeClass("is-selected");
    if (selectedEdge) instance.getElementById(selectedEdge).addClass("is-selected");
    if (selectedNode) instance.getElementById(selectedNode).addClass("is-selected");
  });

  if (failed) {
    return (
      <p className="muted">The drawing could not be loaded. The links are listed beside it.</p>
    );
  }
  return (
    <div
      className="closeup-graph"
      ref={host}
      role="img"
      aria-label="Modules of this finding and the links between them"
    />
  );
}
