import type { ReactNode } from "react";
import { NavLink } from "react-router";
import type { BundleIndex } from "../contracts/generated";
import { useView, viewLink } from "../data/view";
import { SCREENS } from "../screens";
import { AiSwitch } from "./AiSwitch";
import { Badge } from "./Badge";
import { RepoSwitcher } from "./RepoSwitcher";
import { STATUSES, StatusGlyph } from "./Status";

// The tabs, in order. Close-up and Code open from a finding and are not tabs. A path that
// is not in SCREENS yet is simply not shown.
export const TAB_PATHS = ["decisions", "grid", "before-after", "size", "report"];

const TAB_LABELS: Record<string, string> = {
  decisions: "Decisions",
  grid: "Map",
  "before-after": "Before and after",
  size: "Size",
  report: "Report",
};

export const tabs = () =>
  TAB_PATHS.flatMap((path) => {
    const screen = SCREENS.find((candidate) => candidate.path === path);
    return screen ? [{ path, label: TAB_LABELS[path] ?? screen.label }] : [];
  });

const snapshotDate = (index: BundleIndex) =>
  index.snapshots.find((snapshot) => snapshot.sha === index.end_sha)?.date ??
  index.snapshots[index.snapshots.length - 1]?.date;

export function Shell({ index, children }: { index: BundleIndex; children: ReactNode }) {
  const date = snapshotDate(index);
  const aiOff = useView().ai === "off";
  return (
    <div className="app">
      <header className="topbar">
        <span className="topbar__name">CodeXray</span>
        <RepoSwitcher index={index} />
        {date && <span className="topbar__date muted">Snapshot {formatDate(date)}</span>}
        <nav className="tabs" aria-label="Screens">
          {tabs().map((tab) => (
            <NavLink
              key={tab.path}
              to={viewLink(index.repo_id, tab.path, { ai: aiOff ? "off" : undefined })}
              className="tab"
            >
              {tab.label}
            </NavLink>
          ))}
        </nav>
      </header>

      <div className="subbar">
        <div className="legend" aria-label="Legend">
          <span className="legend__group">
            {STATUSES.map((status) => (
              <span key={status.key} className="legend__item">
                <StatusGlyph status={status.key} />
                {status.label}
              </span>
            ))}
          </span>
          <span className="legend__group">
            <span className="legend__item">
              <Badge origin="computed" />
              <span className="legend__desc">every number, the ranking and template text</span>
            </span>
            {aiOff ? (
              <span className="legend__item legend__ai-off">
                AI text is off: every sentence is a computed summary
              </span>
            ) : (
              <span className="legend__item">
                <Badge origin="ai" />
                <span className="legend__desc">
                  sentence written by a model, checked against the facts
                </span>
              </span>
            )}
            <AiSwitch />
          </span>
        </div>
        {index.synthetic && (
          <p className="notice" role="note">
            <strong>Synthetic fixture data.</strong>{" "}
            <span className="notice__more">
              Made by hand for building the app. Nothing here was measured on a real repository.
            </span>
          </p>
        )}
      </div>

      <main className="page">{children}</main>
    </div>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-11-27" to "27 Nov 2026". Parsed by hand so the time zone never shifts the day. */
export function formatDate(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return iso;
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

/** The sponsor date as shown in running text; a bundle without one gets the plain name. */
export function formatSponsorDate(iso: string | null): string {
  return iso ? formatDate(iso) : "the sponsor date";
}
