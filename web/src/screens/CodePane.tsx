// Screen 4, the code pane (spec.md §10.2): the file with the evidence lines highlighted,
// fact chips, and links to the host and to the editor.
import "./code/code.css";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { Badge } from "../components/Badge";
import type { CodeFile, Evidence } from "../contracts/generated";
import { type Bundle, loadCode } from "../data/bundle";
import { useView, viewLink } from "../data/view";
import { factLabel } from "./decisions/words";
import { Highlighted, type LineMark } from "./code/Highlighted";
import { atOf, editorLink, hostLink, parseAt } from "./code/links";

type Loaded =
  { state: "loading" } | { state: "ready"; code: CodeFile } | { state: "failed"; why: string };

const rootKey = (repoId: string) => `codexray.root.${repoId}`;

function readRoot(repoId: string): string {
  try {
    return localStorage.getItem(rootKey(repoId)) ?? "";
  } catch {
    return "";
  }
}

function lineEvidence(evidence: Evidence[]): Evidence[] {
  return evidence.filter(
    (e) => e.kind === "lines" && e.blob_sha && e.start_line !== null && e.end_line !== null,
  );
}

export function CodePane({ bundle }: { bundle: Bundle }) {
  const view = useView();
  const { index } = bundle;
  const repoId = index.repo_id;
  const finding = bundle.findings.findings.find((f) => f.id === view.finding);
  const cited = finding ? lineEvidence(finding.evidence) : [];

  // Without a range in the address, a finding opens at its first cited lines.
  const first = cited[0];
  const at =
    view.at ?? (first ? atOf(first.blob_sha!, first.start_line!, first.end_line!) : undefined);
  const range = at ? parseAt(at) : null;

  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  useEffect(() => {
    if (!range) return;
    let current = true;
    setLoaded({ state: "loading" });
    loadCode(bundle, range.blobSha).then(
      (code) => current && setLoaded({ state: "ready", code }),
      (error: unknown) => current && setLoaded({ state: "failed", why: String(error) }),
    );
    return () => {
      current = false;
    };
  }, [bundle, range?.blobSha]);

  const marks = useMemo(() => {
    const out = new Map<number, LineMark>();
    if (!range) return out;
    const mark = (start: number, end: number, role: string | undefined, focus: boolean) => {
      const kind: LineMark["kind"] = role && /^offending/i.test(role) ? "against" : "evidence";
      for (let line = start; line <= end; line++) {
        if (out.has(line) && !focus) continue;
        out.set(line, { kind, role: line === start ? role : undefined, focus });
      }
    };
    // Other cited ranges of the same finding in this file, then the addressed range on top.
    for (const e of cited) {
      if (e.blob_sha === range.blobSha) mark(e.start_line!, e.end_line!, e.role, false);
    }
    const own = cited.find(
      (e) =>
        e.blob_sha === range.blobSha && e.start_line === range.start && e.end_line === range.end,
    );
    mark(range.start, range.end, own?.role, true);
    return out;
  }, [range?.blobSha, range?.start, range?.end, cited]);

  if (!range) {
    return (
      <div className="code-screen">
        <h1 className="screen-title">Code</h1>
        <div className="empty">
          <h3>No lines selected</h3>
          <p>
            {at
              ? `The address names "${at}", which is not a line range.`
              : "Open a finding's evidence or a cell's lines to see the code behind them."}
          </p>
          <p>
            <Link className="text-link" to={viewLink(repoId, "decisions")}>
              Go to the decisions
            </Link>
          </p>
        </div>
      </div>
    );
  }

  const code = loaded.state === "ready" ? loaded.code : null;
  const path = code?.path ?? cited.find((e) => e.blob_sha === range.blobSha)?.path ?? "";
  const host = code
    ? hostLink(index.host_url, index.end_sha, code.path, range.start, range.end)
    : null;
  const lines =
    range.start === range.end ? `line ${range.start}` : `lines ${range.start} to ${range.end}`;

  return (
    <div className="code-screen">
      <nav className="code-screen__crumbs small" aria-label="Back">
        <Link className="text-link" to={viewLink(repoId, "decisions", { finding: view.finding })}>
          Decisions
        </Link>
        {view.finding && (
          <Link className="text-link" to={viewLink(repoId, "grid", { finding: view.finding })}>
            Grid
          </Link>
        )}
      </nav>

      <header className="code-head">
        <div className="code-head__file">
          <h1 className="code-head__path mono">{path || "Loading…"}</h1>
          <p className="muted small">
            At commit <span className="mono">{index.end_sha.slice(0, 7)}</span>, {lines}. Read-only.
          </p>
        </div>
        <div className="code-head__links">
          {host && (
            <a className="button" href={host} target="_blank" rel="noreferrer">
              Open on host
              <svg className="button__icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
              </svg>
            </a>
          )}
          {code && <EditorLink repoId={repoId} path={code.path} line={range.start} />}
        </div>
      </header>

      <div className="code-screen__body">
        <div className="code-screen__main">
          {loaded.state === "failed" && (
            <div className="empty" role="alert">
              <h3>This file could not be loaded</h3>
              <p className="small">{loaded.why}</p>
            </div>
          )}
          {loaded.state === "loading" && <p className="muted">Loading the file…</p>}
          {code && <Highlighted text={code.text} language={code.language} marks={marks} />}
          {code && (
            <p className="footnote">
              <Badge origin="computed" />
              Every cited file and line exists at the pinned commit. Lines are counted from 1.
            </p>
          )}
        </div>

        {finding && (
          <aside className="code-screen__side" aria-label="Finding">
            <p className="small muted">Finding {finding.priority.rank}</p>
            <h2 className="code-side__title">{finding.title}</h2>

            <h3 className="panel-head">Facts</h3>
            <ul className="chips">
              {finding.facts.map((fact) => {
                const { key, value } = factLabel(fact);
                return (
                  <li key={fact.key} className="chip">
                    <Badge origin="computed" />
                    {key} <b>{value}</b>
                  </li>
                );
              })}
            </ul>

            <h3 className="panel-head">Evidence</h3>
            <ul className="code-evidence">
              {finding.evidence.map((e) => {
                const target =
                  e.kind === "lines" && e.blob_sha && e.start_line !== null && e.end_line !== null
                    ? atOf(e.blob_sha, e.start_line, e.end_line)
                    : null;
                const here = target === atOf(range.blobSha, range.start, range.end);
                const where =
                  e.kind === "commits"
                    ? `${e.commits.length} commit${e.commits.length === 1 ? "" : "s"}`
                    : e.start_line === e.end_line
                      ? `${e.path}:${e.start_line}`
                      : `${e.path}:${e.start_line}-${e.end_line}`;
                const body = (
                  <>
                    <span className="mono code-evidence__id">{e.id}</span>
                    <span className="code-evidence__body">
                      <span className="mono code-evidence__loc">{where}</span>
                      <span className="muted small">{e.role}</span>
                    </span>
                  </>
                );
                return (
                  <li key={e.id}>
                    {target ? (
                      <Link
                        className={`code-evidence__row${here ? " is-here" : ""}`}
                        aria-current={here ? "location" : undefined}
                        to={viewLink(repoId, "code", { finding: finding.id, at: target })}
                      >
                        {body}
                      </Link>
                    ) : (
                      <div className="code-evidence__row">{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          </aside>
        )}
      </div>
    </div>
  );
}

/** The editor link needs the reader's own clone, so the folder is asked for once. */
function EditorLink({ repoId, path, line }: { repoId: string; path: string; line: number }) {
  const [root, setRoot] = useState(() => readRoot(repoId));
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(root);

  const save = (event: FormEvent) => {
    event.preventDefault();
    const value = draft.trim();
    try {
      if (value) localStorage.setItem(rootKey(repoId), value);
      else localStorage.removeItem(rootKey(repoId));
    } catch {
      // Storage can be blocked; the link still works for this visit.
    }
    setRoot(value);
    setEditing(false);
  };

  if (root && !editing) {
    return (
      <span className="editor-link">
        <a className="button button--primary" href={editorLink(root, path, line)}>
          Open in editor
          <svg className="button__icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="m16 18 6-6-6-6M8 6l-6 6 6 6" />
          </svg>
        </a>
        <button
          type="button"
          className="text-link small"
          onClick={() => {
            setDraft(root);
            setEditing(true);
          }}
          title={root}
        >
          Change folder
        </button>
      </span>
    );
  }

  return (
    <form className="editor-form" onSubmit={save}>
      <label className="editor-form__label small" htmlFor="clone-root">
        Folder of your clone, for the editor link
      </label>
      <span className="editor-form__row">
        <input
          id="clone-root"
          className="editor-form__input mono"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="/Users/you/code/repository"
          spellCheck={false}
          autoComplete="off"
        />
        <button type="submit" className="button">
          Save
        </button>
      </span>
    </form>
  );
}
