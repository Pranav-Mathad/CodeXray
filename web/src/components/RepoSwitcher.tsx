// Moves between the repositories in bundles/index.json, keeping the screen. The rest of
// the address names things inside one repository, so only the AI choice is carried over.
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import type { BundleIndex } from "../contracts/generated";
import { useBundles } from "../data/context";
import { useView, viewLink } from "../data/view";

export function RepoSwitcher({ index }: { index: BundleIndex }) {
  const bundles = useBundles();
  const view = useView();
  const { pathname } = useLocation();
  const screen = pathname.split("/")[2] || "decisions";
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (
        event instanceof KeyboardEvent
          ? event.key === "Escape"
          : !ref.current?.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  const pill = (
    <>
      <span className="topbar__repo-name">{index.repo}</span>
      <span className="mono muted">{index.end_sha.slice(0, 7)}</span>
    </>
  );

  if (bundles.length < 2) {
    return (
      <span className="topbar__repo" title={`Pinned at ${index.end_sha}`}>
        {pill}
      </span>
    );
  }

  return (
    <div className="repo-switch" ref={ref}>
      <button
        type="button"
        className="topbar__repo repo-switch__button"
        aria-haspopup="true"
        aria-expanded={open}
        title={`Pinned at ${index.end_sha}`}
        onClick={() => setOpen(!open)}
      >
        {pill}
        <svg className="repo-switch__chevron" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <ul className="repo-switch__menu" aria-label="Repositories">
          {bundles.map((bundle) => {
            const current = bundle.repo_id === index.repo_id;
            return (
              <li key={bundle.repo_id}>
                <Link
                  className={`repo-switch__item${current ? " is-current" : ""}`}
                  aria-current={current ? "true" : undefined}
                  to={viewLink(bundle.repo_id, screen, { ai: view.ai })}
                  onClick={() => setOpen(false)}
                >
                  <svg className="repo-switch__tick" viewBox="0 0 24 24" aria-hidden="true">
                    {current && <path d="M20 6 9 17l-5-5" />}
                  </svg>
                  <span>
                    <span className="repo-switch__label">{bundle.label}</span>
                    <span className="mono muted small">{bundle.repo_id}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
