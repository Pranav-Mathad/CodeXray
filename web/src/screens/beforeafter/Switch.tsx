import { formatDate } from "../../components/Shell";
import type { SnapshotRef } from "../../contracts/generated";
import type { Side } from "./compare";

const ROLE: Record<string, string> = {
  sponsor_date: "sponsor date",
  end: "pinned commit",
  quarter: "quarter",
  adoption: "adoption detected",
};

interface Props {
  before: SnapshotRef;
  after: SnapshotRef;
  side: Side;
  onChange: (side: Side) => void;
}

/** Two dates on one layout. Only the colours change when you switch (spec.md §10.4). */
export function Switch({ before, after, side, onChange }: Props) {
  const option = (which: Side, ref: SnapshotRef) => (
    <button
      type="button"
      className={`date-switch__option${side === which ? " is-on" : ""}`}
      aria-pressed={side === which}
      onClick={() => onChange(which)}
    >
      <span className="date-switch__date">{formatDate(ref.date)}</span>
      <span className="date-switch__role">{ROLE[ref.role] ?? ref.role}</span>
    </button>
  );
  return (
    <div className="date-switch" role="group" aria-label="Snapshot date">
      {option("before", before)}
      {option("after", after)}
    </div>
  );
}
