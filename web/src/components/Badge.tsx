// Every sentence on screen says where it came from (spec.md §10.3): "AI" for text a model
// wrote and the checks accepted, "Computed" for everything ordinary code worked out.
export type Origin = "ai" | "computed";

export function Badge({ origin }: { origin: Origin }) {
  return origin === "ai" ? (
    <span className="badge badge--ai" title="Written by an AI model from the facts, then checked">
      AI
    </span>
  ) : (
    <span className="badge badge--computed" title="Worked out by ordinary code">
      Computed
    </span>
  );
}
