import type { DecisionCheck } from "../contracts/generated";

type StatusKey = DecisionCheck["status"];

interface StatusInfo {
  key: StatusKey;
  label: string;
  glyph: string;
  colour: string;
}

// Every status has its own glyph shape as well as its own colour (spec.md §9.2).
export const STATUSES: StatusInfo[] = [
  { key: "holding", label: "Holding", glyph: "●", colour: "var(--status-holding)" },
  {
    key: "mostly_holding",
    label: "Mostly holding",
    glyph: "◐",
    colour: "var(--status-mostly-holding)",
  },
  { key: "spreading", label: "Spreading", glyph: "▲", colour: "var(--status-spreading)" },
  { key: "slipping", label: "Slipping", glyph: "▼", colour: "var(--status-slipping)" },
  { key: "broken", label: "Broken", glyph: "■", colour: "var(--status-broken)" },
];

const BY_KEY = new Map(STATUSES.map((status) => [status.key, status]));

export function Status({ status }: { status: StatusKey }) {
  const info = BY_KEY.get(status)!;
  return (
    <span className="status">
      <span className="status__glyph" style={{ color: info.colour }} aria-hidden="true">
        {info.glyph}
      </span>
      {info.label}
    </span>
  );
}
