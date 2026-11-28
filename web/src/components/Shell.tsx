import type { ReactNode } from "react";
import { NavLink } from "react-router";
import type { BundleIndex } from "../contracts/generated";
import { SCREENS } from "../screens";
import { STATUSES } from "./Status";

export function Shell({ index, children }: { index: BundleIndex; children: ReactNode }) {
  return (
    <>
      <header className="topbar">
        <span className="topbar__name">CodeXray</span>
        <span className="topbar__repo">
          {index.repo} <span className="mono">@ {index.end_sha.slice(0, 10)}</span>
        </span>
        <nav className="tabs" aria-label="Screens">
          {SCREENS.map((screen) => (
            <NavLink key={screen.path} to={`/${index.repo_id}/${screen.path}`}>
              {screen.label}
            </NavLink>
          ))}
        </nav>
      </header>
      {index.synthetic && (
        <p className="notice" role="note">
          Synthetic fixture data, made by hand for building the app. Nothing here was measured on a
          real repository.
        </p>
      )}
      <main>{children}</main>
      <footer className="legend" aria-label="Legend">
        {STATUSES.map((status) => (
          <span key={status.key}>
            <span className="status__glyph" style={{ color: status.colour }} aria-hidden="true">
              {status.glyph}
            </span>
            {status.label}
          </span>
        ))}
        <span>
          <span className="badge">Computed</span>worked out by ordinary code
        </span>
        <span>
          <span className="badge">AI</span>written by an AI model from those facts
        </span>
      </footer>
    </>
  );
}
