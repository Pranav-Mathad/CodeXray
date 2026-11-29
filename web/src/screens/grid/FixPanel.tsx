// "Try the fix" and "Try all cheap-loop fixes" (spec.md §8.5, §10.3). The numbers come
// from the simulation the pipeline already ran; nothing is computed here.
import { Badge } from "../../components/Badge";
import type { BatchSimulation, Finding } from "../../contracts/generated";
import type { View } from "../../data/view";
import { NOTHING_CHANGED_TEXT, NOT_SIMULATED_TEXT, simulationKind } from "../decisions/FixFirst";

interface Props {
  finding: Finding | undefined;
  batch: BatchSimulation | null;
  fix: View["fix"];
  setFix: (fix: View["fix"]) => void;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function Warning({ exceptions }: { exceptions: string[] }) {
  if (exceptions.length === 0) return null;
  return (
    <div className="fix-panel__warning" role="alert">
      <strong>This fix creates {plural(exceptions.length, "new exception")}:</strong>
      <ul>
        {exceptions.map((id) => (
          <li key={id} className="mono">
            {id}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function FixPanel({ finding, batch, fix, setFix }: Props) {
  const simulation = finding?.simulation;
  const kind = simulationKind(finding);
  const canTry = kind !== "not-simulated" && kind !== "nothing-changed";
  const oneOn = fix === "one" && canTry;
  const allOn = fix === "all" && batch !== null;
  if (!finding && !batch) return null;

  return (
    <section className={`fix-panel${oneOn || allOn ? " is-on" : ""}`} aria-label="Simulated fixes">
      {finding && (
        <div className="fix-panel__row">
          <div className="fix-panel__text">
            <p className="fix-panel__title">
              <Badge origin="computed" />
              {oneOn
                ? kind === "effect-if-removed"
                  ? "Effect if the link is removed"
                  : kind === "link-remains"
                    ? "Fix simulated: the link remains"
                    : "Fix checked by simulation"
                : `The fix for finding ${finding.priority.rank}`}
            </p>
            {!canTry && (
              <p className="muted small">
                {kind === "nothing-changed" ? NOTHING_CHANGED_TEXT : NOT_SIMULATED_TEXT}
              </p>
            )}
            {oneOn && simulation && (
              <p className="small">
                {simulation.loops_before !== null && simulation.loops_after !== null
                  ? `loops ${simulation.loops_before} to ${simulation.loops_after}, `
                  : ""}
                links removed {simulation.links_removed}, links added {simulation.links_added}
              </p>
            )}
            {canTry && !oneOn && (
              <p className="muted small">Applies the proposed fix to a copy of the map.</p>
            )}
          </div>
          {canTry && (
            <button
              type="button"
              className={`button${oneOn ? "" : " button--primary"}`}
              aria-pressed={oneOn}
              onClick={() => setFix(oneOn ? undefined : "one")}
            >
              {oneOn ? "Undo the fix" : "Try the fix"}
            </button>
          )}
        </div>
      )}
      {oneOn && simulation && <Warning exceptions={simulation.new_exceptions} />}

      {batch && (
        <div className="fix-panel__row">
          <div className="fix-panel__text">
            <p className="fix-panel__title">
              <Badge origin="computed" />
              {allOn ? "All cheap-loop fixes, checked together" : "All cheap-loop fixes"}
            </p>
            <p className={allOn ? "small" : "muted small"}>
              {plural(batch.fixes_applied, "fix", "fixes")} applied, {batch.fixes_skipped} skipped:
              loops {batch.loops_before} to {batch.loops_after}
              {allOn && `, links removed ${batch.links_removed}, links added ${batch.links_added}`}
            </p>
          </div>
          <button
            type="button"
            className={`button${allOn || finding ? "" : " button--primary"}`}
            aria-pressed={allOn}
            onClick={() => setFix(allOn ? undefined : "all")}
          >
            {allOn ? "Undo all" : "Try all cheap-loop fixes"}
          </button>
        </div>
      )}
      {allOn && batch && <Warning exceptions={batch.new_exceptions} />}
    </section>
  );
}
