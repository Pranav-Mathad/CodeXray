// Turns AI-written text off for the whole app. The report stays complete with it off: every
// finding falls back to its computed summary (spec.md §8.7), and the ranking never moves.
import { useSetView, useView } from "../data/view";

export function AiSwitch() {
  const view = useView();
  const setView = useSetView();
  const on = view.ai !== "off";
  return (
    <span className="ai-switch">
      <span id="ai-switch-label" className="ai-switch__label">
        AI text
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby="ai-switch-label"
        className={`ai-switch__track${on ? " is-on" : ""}`}
        onClick={() => setView({ ai: on ? "off" : undefined })}
      >
        <span className="ai-switch__knob" />
      </button>
    </span>
  );
}
