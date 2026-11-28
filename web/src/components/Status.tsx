import type { DecisionCheck } from "../contracts/generated";

export type StatusKey = DecisionCheck["status"];

export interface StatusInfo {
  key: StatusKey;
  label: string;
  /** SVG path in a 12 by 12 box. Every status has its own shape as well as its own colour. */
  glyph: string;
  colour: string;
}

// Ordered from best to worst, the order the legend and the status list use (spec.md §9.2).
export const STATUSES: StatusInfo[] = [
  {
    key: "holding",
    label: "Holding",
    glyph: "M6 1a5 5 0 1 0 0 10A5 5 0 0 0 6 1z",
    colour: "var(--status-holding)",
  },
  {
    key: "mostly_holding",
    label: "Mostly holding",
    glyph: "M6 1a5 5 0 1 0 0 10A5 5 0 0 0 6 1zm0 1.5a3.5 3.5 0 0 1 0 7z",
    colour: "var(--status-mostly-holding)",
  },
  {
    key: "spreading",
    label: "Spreading",
    glyph:
      "M6 1a5 5 0 1 0 0 10A5 5 0 0 0 6 1zm0 1.5a3.5 3.5 0 1 1 0 7a3.5 3.5 0 0 1 0-7zm0 2a1.5 1.5 0 1 0 0 3a1.5 1.5 0 0 0 0-3z",
    colour: "var(--status-spreading)",
  },
  {
    key: "slipping",
    label: "Slipping",
    glyph: "M1 2.5h10L6 11z",
    colour: "var(--status-slipping)",
  },
  {
    key: "broken",
    label: "Broken",
    glyph: "M6 .5L11.5 6L6 11.5L.5 6z",
    colour: "var(--status-broken)",
  },
];

const BY_KEY = new Map(STATUSES.map((status) => [status.key, status]));

export function statusInfo(status: StatusKey): StatusInfo {
  return BY_KEY.get(status)!;
}

export function StatusGlyph({ status }: { status: StatusKey }) {
  const info = statusInfo(status);
  return (
    <svg className="status__glyph" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d={info.glyph} fill={info.colour} fillRule="evenodd" />
    </svg>
  );
}

export function Status({ status }: { status: StatusKey }) {
  return (
    <span className="status">
      <StatusGlyph status={status} />
      {statusInfo(status).label}
    </span>
  );
}
