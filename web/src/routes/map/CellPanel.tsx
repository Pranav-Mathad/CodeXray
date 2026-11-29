import { ArrowRight, ExternalLink, SquareCode, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { findingPath, type MapView } from "../../cx/address";
import { readCloneRoot, writeCloneRoot } from "../../cx/clone";
import { cellKey } from "../../cx/grid";
import { editorLink, fmt, hostLink } from "../../cx/meta";
import type { Finding, RepoBundle } from "../../cx/types";
import { FOCUS, cn } from "../../components/cx/cn";

const plainLinks = (v: number) => (v === 1 ? "1 link" : `${fmt(v)} links`);

/** The links behind one selected cell, each one click from the code (spec.md §10.3). */
export function CellPanel({
  repo,
  cell: [i, j],
  view,
  values,
  redrawn,
  change,
  changeSource,
  finding,
  onClose,
}: {
  repo: RepoBundle;
  cell: [number, number];
  view: MapView | "fix";
  values: number[][];
  redrawn: boolean;
  change?: { before: number; after: number };
  changeSource: string;
  finding?: Finding;
  onClose: () => void;
}) {
  const [root, setRoot] = useState(() => readCloneRoot(repo.id));
  const src = repo.modules[i]!;
  const dst = repo.modules[j]!;
  const links = repo.cellLinks[cellKey(src.id, dst.id)];
  const now = repo.matrix[i]![j]!;
  const shown = values[i]![j]!;
  const back = values[j]![i]!;
  const against = i > j;
  const refs = (links?.refs ?? []).filter((r) => r.kind === "lines" && r.path);

  if (i === j) return null;

  const viewCount =
    view === "before"
      ? `${plainLinks(shown)} at ${repo.beforeDate}`
      : redrawn
        ? `${plainLinks(shown)} after the simulated change`
        : `${plainLinks(shown)} at ${repo.snapshotDate}`;

  return (
    <section
      aria-label="Selected cell"
      className="flex flex-col overflow-hidden rounded-lg border bg-card"
    >
      <div className="flex items-start justify-between gap-3 border-b p-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="flex flex-wrap items-center gap-1.5 font-mono text-sm font-semibold">
            {src.name} <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden />{" "}
            {dst.name}
          </h3>
          <p className="flex flex-col font-mono text-[10px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">
            <span>{src.path}</span>
            <span>→ {dst.path}</span>
          </p>
          <p className="text-xs text-muted-foreground">
            <span className="font-mono text-foreground tabular">{viewCount}</span>
            {shown > 0 && (
              <>
                {" · "}
                <span className={against ? "text-accent" : "text-primary"}>
                  {against ? "against the grain" : "with the grain"}
                </span>
              </>
            )}
          </p>
          {change && (
            <p className="font-mono text-xs text-muted-foreground tabular">
              {fmt(change.before)} → {fmt(change.after)} {changeSource}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            The other way round, {dst.name} uses {src.name}{" "}
            {back === 0 ? "not at all" : back === 1 ? "once" : `${fmt(back)} times`}
            {view === "before" ? ` at ${repo.beforeDate}` : ""}.
          </p>
          {(!src.presentAtEnd || !dst.presentAtEnd) && (
            <p className="text-xs text-muted-foreground italic">
              {!src.presentAtEnd ? src.name : dst.name} exists only at the before date.
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className={cn(
            "rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground",
            FOCUS,
          )}
          aria-label="Clear the selected cell"
          title="Clear (Escape)"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>

      {finding && (
        <Link
          to={findingPath(repo.id, finding.slug)}
          className={cn(
            "flex items-center justify-between gap-3 border-b bg-ink px-4 py-2.5 text-sm text-ink-foreground hover:opacity-90",
            FOCUS,
          )}
        >
          <span className="min-w-0 truncate">
            <span className="font-mono text-xs opacity-70">#{finding.rank}</span> {finding.title}
          </span>
          <ArrowRight className="size-4 shrink-0" aria-hidden />
        </Link>
      )}

      <div className="flex flex-col gap-2 border-b px-4 py-3">
        <p className="text-xs font-medium">
          Links at {repo.snapshotDate}
          {view !== "now" && (
            <span className="font-normal text-muted-foreground">
              {" "}
              · the file list is stored for the end snapshot only
            </span>
          )}
        </p>
        {now === 0 || !links ? (
          <p className="text-sm text-muted-foreground">
            No links in this cell at {repo.snapshotDate}.
          </p>
        ) : (
          <p className="font-mono text-[11px] text-muted-foreground">
            showing {fmt(refs.length)} of {plainLinks(links.count)}
            {refs.length < links.count && " · the pipeline keeps a few lines per cell"}
          </p>
        )}
      </div>

      {refs.length > 0 && (
        <ul className="max-h-[420px] divide-y overflow-y-auto">
          {refs.map((r) => {
            const lines =
              r.startLine === null
                ? ""
                : r.endLine && r.endLine !== r.startLine
                  ? `:${r.startLine}-${r.endLine}`
                  : `:${r.startLine}`;
            const host = hostLink(repo, r.path!, r.startLine, r.endLine);
            const editor = editorLink(root, r.path!, r.startLine);
            const short = r.path!.split("/").slice(-2).join("/");
            return (
              <li key={r.id} className="flex items-start justify-between gap-2 px-4 py-2.5">
                <div className="flex min-w-0 flex-col gap-0.5">
                  {host ? (
                    <a
                      href={host}
                      target="_blank"
                      rel="noreferrer"
                      title={`${r.path}${lines}`}
                      className={cn("truncate rounded-sm font-mono text-xs hover:underline", FOCUS)}
                    >
                      {short}
                      <span className="text-primary">{lines}</span>
                    </a>
                  ) : (
                    <span title={`${r.path}${lines}`} className="truncate font-mono text-xs">
                      {short}
                      <span className="text-primary">{lines}</span>
                    </span>
                  )}
                  <span className="truncate font-mono text-[10px] text-muted-foreground">
                    {r.path}
                  </span>
                  <span className="text-[10px] text-muted-foreground">{r.role}</span>
                </div>
                <span className="flex shrink-0 items-center gap-1">
                  {host && (
                    <a
                      href={host}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Open ${r.path}${lines} on the host`}
                      className={cn(
                        "rounded-sm p-1 text-muted-foreground hover:text-foreground",
                        FOCUS,
                      )}
                    >
                      <ExternalLink className="size-3.5" aria-hidden />
                    </a>
                  )}
                  {editor && (
                    <a
                      href={editor}
                      aria-label={`Open ${r.path}${lines} in your editor`}
                      className={cn(
                        "rounded-sm p-1 text-muted-foreground hover:text-foreground",
                        FOCUS,
                      )}
                    >
                      <SquareCode className="size-3.5" aria-hidden />
                    </a>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {refs.length > 0 && <CloneFolder repoId={repo.id} root={root} onSave={setRoot} />}
    </section>
  );
}

/** The reader's clone folder, for editor links; kept in this browser only. */
function CloneFolder({
  repoId,
  root,
  onSave,
}: {
  repoId: string;
  root: string | null;
  onSave: (root: string | null) => void;
}) {
  const [draft, setDraft] = useState(root ?? "");
  return (
    <details className="border-t px-4 py-2.5 text-xs text-muted-foreground">
      <summary className={cn("cursor-pointer rounded-sm", FOCUS)}>
        {root ? "Editor links use your clone folder" : "Add editor links: give your clone folder"}
      </summary>
      <form
        className="mt-2 flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          writeCloneRoot(repoId, draft);
          onSave(draft.trim() || null);
        }}
      >
        <label className="sr-only" htmlFor={`clone-${repoId}`}>
          Clone folder
        </label>
        <input
          id={`clone-${repoId}`}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="/path/to/your/clone"
          className={cn(
            "min-w-0 flex-1 rounded-md border bg-background px-2 py-1 font-mono",
            FOCUS,
          )}
        />
        <button
          type="submit"
          className={cn("rounded-md border px-2 py-1 text-foreground hover:bg-muted", FOCUS)}
        >
          Save
        </button>
      </form>
    </details>
  );
}
