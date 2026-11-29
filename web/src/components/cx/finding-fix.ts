// What a finding proposes and what its stored simulation can be said to show (spec.md §8.5,
// §8.7). Shared by the findings list and the finding page so both word it the same way.
import { NO_FIX_TEXT, SIMULATION } from "../../cx/meta";
import type { Finding, FixAction, RepoBundle, TextSource } from "../../cx/types";

export interface ProposedFix {
  text: string;
  action: FixAction;
  /** "ai" for job B's fix, "computed" for the template's. */
  source: TextSource;
}

/** The fix the finding proposes, or null when it proposes none. */
export function fixOf(f: Finding): ProposedFix | null {
  if (f.judgement) {
    if (f.judgement.action === "none") return null;
    return { text: f.judgement.fixText, action: f.judgement.action, source: "ai" };
  }
  const c = f.computedFix;
  if (!c || c.action === "none" || !c.text.trim()) return null;
  return { text: c.text, action: c.action, source: "computed" };
}

/** True when the stored simulation changed the map, so the fix can be tried on it. */
export function hasSimulatedFix(f: Finding): boolean {
  const kind = f.simulation?.kind;
  return (
    fixOf(f) !== null &&
    kind !== undefined &&
    kind !== "not-simulated" &&
    kind !== "nothing-changed"
  );
}

/** One short phrase for a list row: the simulation result, or that no fix is proposed. */
export function simulationShort(f: Finding): string {
  if (!fixOf(f)) return NO_FIX_TEXT;
  return SIMULATION[f.simulation?.kind ?? "not-simulated"].short;
}

/** A module id as its short grid name, or the id itself when it is not a module of the grid. */
export function moduleLabel(repo: RepoBundle, id: string | null): string | null {
  if (!id) return null;
  return repo.modules.find((m) => m.id === id)?.name ?? id.replace(/^M:/, "");
}

/** The weight of one ranking input, as stored in the report, or null when not stored. */
export function weightOf(repo: RepoBundle, key: "S" | "R" | "P"): number | null {
  const w = repo.weights[key];
  return typeof w === "number" ? w : null;
}

/** Every finding of the repository: the top 10, then the rest, both in stored rank order. */
export function allFindings(repo: RepoBundle): Finding[] {
  return [...repo.findings, ...repo.supporting];
}
