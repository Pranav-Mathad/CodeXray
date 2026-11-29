// Words for the ids in the bundle. Calm and factual, never blaming anyone (AGENTS.md).
import type {
  DecisionSource,
  Evidence,
  Fact,
  Finding,
  Fix,
  Judgement,
  Origin,
  Trend,
} from "../../contracts/generated";

export const TYPE_LABEL: Record<Finding["type"], string> = {
  broken_rule: "Broken rule",
  cheap_loop: "Cheap loop to cut",
  foundation_on_features: "Foundation depending on features",
  shaky_foundation: "Shaky foundation",
  hidden_partners: "Hidden partners",
  overloaded_class: "Overloaded class",
  large_complex_changed: "Large, complex, often changed",
};

export const VERDICT_LABEL: Record<Judgement["verdict"], string> = {
  misplaced_type: "Misplaced type",
  missing_api: "Missing API",
  legitimate_wiring: "Legitimate wiring",
  mixed_concerns: "Mixed concerns",
  single_concern: "Single concern",
  insufficient_evidence: "Insufficient evidence",
};

/** `since` is the sponsor date as shown, such as "1 Mar 2025" or "the sponsor date". */
export function trendLabel(status: Trend["status"], since: string): string {
  switch (status) {
    case "new_since_2025_03":
      return `New since ${since}`;
    case "worse":
      return "Worse than at the earlier snapshots";
    case "better":
      return "Better than at the earlier snapshots";
    case "unchanged":
      return "Unchanged across snapshots";
  }
}

/**
 * False when the pipeline measured no line origin for a finding. Its note then says why,
 * and both shares are 0 without being measurements.
 */
export const originMeasured = (origin: Origin) =>
  !/^(No line origin applies|Line origin was not collected)/.test(origin.note);

export const SOURCE_LABEL: Record<DecisionSource["kind"], string> = {
  enforced: "Enforced by the project",
  written: "Written decision",
  habit: "Measured habit",
  universal: "Built in",
};

export const ACTION_LABEL: Record<Fix["action"], string> = {
  move_symbol: "Move a symbol",
  route_through_api: "Route through the API",
  invert_dependency: "Invert the dependency",
  extract_interface: "Extract an interface",
  split_by_responsibility: "Split by responsibility",
  none: "No improvement proposed",
};

export const num = (value: number) => value.toLocaleString("en-US");

export const percent = (share: number) => {
  const p = share * 100;
  // One decimal only where rounding to a whole number would hide a real difference.
  return `${p === 100 || p === 0 || Number.isInteger(p) ? p.toFixed(0) : p.toFixed(1)}%`;
};

export function evidenceLocation(evidence: Evidence): string {
  if (evidence.kind === "commits") {
    const n = evidence.commits.length;
    return `${n} commit${n === 1 ? "" : "s"}`;
  }
  const { path, start_line: start, end_line: end } = evidence;
  if (start === null || start === undefined) return path ?? "";
  return start === end ? `${path}:${start}` : `${path}:${start}-${end}`;
}

export function sourceLocation(source: DecisionSource): string | null {
  if (!source.path) return null;
  const lines = source.lines;
  if (!lines || lines.length === 0) return source.path;
  const first = lines[0];
  const last = lines[lines.length - 1];
  return first === last ? `${source.path}:${first}` : `${source.path}:${first}-${last}`;
}

export function factLabel(fact: Fact): { key: string; value: string } {
  const key = fact.key.replace(/_/g, " ");
  // Units are stored in the plural; one of something reads "1 link", not "1 links".
  const unit =
    fact.unit && fact.value === 1 && fact.unit.endsWith("s") ? fact.unit.slice(0, -1) : fact.unit;
  const value =
    typeof fact.value === "number"
      ? `${num(fact.value)}${unit ? ` ${unit}` : ""}`
      : String(fact.value);
  return { key: key.charAt(0).toUpperCase() + key.slice(1), value };
}
