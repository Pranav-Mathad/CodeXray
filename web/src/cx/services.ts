// The report's summary: the findings ranked first, grouped by the module whose code makes
// each problem, so the report can name the parts of the code that go against a decision and
// the parts at risk. Grouping only; the order is the pipeline's rank (spec.md §11.1).
import { TYPE } from "./meta";
import type { Finding, ModuleInfo, RepoBundle } from "./types";

/** "failing": code here goes against a decision. "at_risk": a pressure point, no exception. */
export type ServiceState = "failing" | "at_risk";

export interface Service {
  module: ModuleInfo;
  state: ServiceState;
  /** Its findings among the top ranked, by rank. */
  findings: Finding[];
  /**
   * The finding whose text speaks for the service: the first with an AI judgement, else the
   * first. For a failing module, only findings that go against a decision are considered.
   */
  lead: Finding;
}

/** True for a finding whose code goes against a decision (the vermilion group). */
export const againstDecision = (f: Finding): boolean => TYPE[f.type].group === "Decision exception";

/**
 * The modules whose code makes the problem: every target except the one being used. For
 * "A uses B against a decision" that is A; for a file or a class, its own module.
 */
export function makerModules(f: Finding): string[] {
  const out: string[] = [];
  for (const t of f.targets) {
    if (t.role === "target" || !t.module || out.includes(t.module)) continue;
    out.push(t.module);
  }
  return out.length > 0 ? out : f.modules;
}

/**
 * The top-ranked findings grouped by maker module: the failing modules first, then those at
 * risk, each group in the order of its best rank.
 */
export function servicesOf(repo: RepoBundle): Service[] {
  const byId = new Map(repo.modules.map((m) => [m.id, m]));
  const groups = new Map<string, Finding[]>();
  for (const f of repo.findings) {
    for (const id of makerModules(f)) {
      const list = groups.get(id) ?? [];
      list.push(f);
      groups.set(id, list);
    }
  }
  const services: Service[] = [];
  for (const [id, findings] of groups) {
    const module = byId.get(id);
    if (!module) continue;
    findings.sort((a, b) => a.rank - b.rank);
    const failing = findings.some(againstDecision);
    // A failing module speaks through a finding that goes against the decision.
    const pool = failing ? findings.filter(againstDecision) : findings;
    services.push({
      module,
      state: failing ? "failing" : "at_risk",
      findings,
      lead: pool.find((f) => f.judgement) ?? pool[0]!,
    });
  }
  const order = (s: Service) => (s.state === "failing" ? 0 : 1);
  return services.sort(
    (a, b) =>
      order(a) - order(b) ||
      a.findings[0]!.rank - b.findings[0]!.rank ||
      a.module.index - b.module.index,
  );
}
