// The cited code of one finding (spec.md §4.4, §10.2 screen 4). Evidence is grouped by
// file. Each open file shows an excerpt around every cited range with a few lines of
// context, the cited lines highlighted; the text loads only when a file is opened, and its
// colours after that. Every block links to the host, pinned to the snapshot commit, and to
// the reader's own editor once the reader has given the clone folder.
import {
  ChevronRight,
  ExternalLink,
  FolderOpen,
  GitCommitHorizontal,
  SquareCode,
} from "lucide-react";
import { type FormEvent, useEffect, useId, useState } from "react";
import type { ThemedToken } from "shiki/core";
import { readCloneRoot, writeCloneRoot } from "../../cx/clone";
import { editorLink, hostLink } from "../../cx/meta";
import type { Evidence, RepoBundle } from "../../cx/types";
import { loadEvidenceCode } from "../../data/repo";
import { FOCUS, cn } from "./cn";
import { splitLines, tokenStyle, tokenizeRange } from "./code-highlight";
import { useLoaded } from "./use-page";

/** Files open when the page loads; the rest are listed and open on click. */
const OPEN_FILES = 3;
/** Lines of context above and below each cited range. */
const CONTEXT = 3;
/** Lines of a long cited range shown before "Show more lines". */
const RANGE_CAP = 30;
/** Lines added on each side by one "Show more lines". */
const MORE = 40;
/** Commits listed before "Show all". */
const COMMITS_SHOWN = 12;

interface FileGroup {
  key: string;
  path: string;
  blobSha: string | null;
  records: Evidence[];
}

/** File evidence grouped by path in the order it was cited; commit evidence on its own. */
function groupEvidence(evidence: Evidence[]): { files: FileGroup[]; commits: Evidence[] } {
  const files: FileGroup[] = [];
  const commits: Evidence[] = [];
  const byKey = new Map<string, FileGroup>();
  for (const ev of evidence) {
    if (ev.kind === "commits" || !ev.path) {
      commits.push(ev);
      continue;
    }
    const key = `${ev.path}@${ev.blobSha ?? ""}`;
    let group = byKey.get(key);
    if (!group) {
      group = { key, path: ev.path, blobSha: ev.blobSha, records: [] };
      byKey.set(key, group);
      files.push(group);
    }
    group.records.push(ev);
  }
  return { files, commits };
}

/** "4", "4–9", "4, 5, 6", "4, 5 and 12 more". */
function rangesText(records: Evidence[], max = 4): string {
  const parts = records
    .filter((r) => r.startLine !== null)
    .map((r) =>
      r.endLine !== null && r.endLine !== r.startLine
        ? `${r.startLine}–${r.endLine}`
        : `${r.startLine}`,
    );
  const unique = [...new Set(parts)];
  if (unique.length <= max) return unique.join(", ");
  return `${unique.slice(0, max).join(", ")} and ${unique.length - max} more`;
}

const rolesText = (records: Evidence[]) => [...new Set(records.map((r) => r.role))].join(", ");

const hostName = (host: string) => {
  try {
    return new URL(host).host;
  } catch {
    return host;
  }
};

const linkCls = cn(
  "inline-flex items-center gap-1 rounded-sm text-muted-foreground hover:text-foreground",
  FOCUS,
);

export function EvidencePane({ repo, evidence }: { repo: RepoBundle; evidence: Evidence[] }) {
  const { files, commits } = groupEvidence(evidence);
  const [root, setRoot] = useState<string | null>(() => readCloneRoot(repo.id));
  const [editing, setEditing] = useState(false);
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const [moreFiles, setMoreFiles] = useState(false);
  const [showCommits, setShowCommits] = useState(false);
  const shown = files.slice(0, OPEN_FILES);
  const listed = files.slice(OPEN_FILES);
  const commitCount = commits.reduce((n, ev) => n + ev.commits.length, 0);
  const listId = useId();
  const commitsId = useId();

  return (
    <section className="flex flex-col gap-3" aria-labelledby="evidence">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h3 id="evidence" className="text-lg font-semibold tracking-tight">
          Evidence
        </h3>
        <span className="font-mono text-xs text-muted-foreground">
          {evidence.length} {evidence.length === 1 ? "record" : "records"}
          {files.length > 0 &&
            ` in ${files.length} ${files.length === 1 ? "file" : "files"}`} @{" "}
          {repo.endSha.slice(0, 7)}
        </span>
      </div>
      <CloneFolder
        repoId={repo.id}
        root={root}
        editing={editing}
        onEdit={setEditing}
        onSave={(value) => {
          writeCloneRoot(repo.id, value);
          setRoot(value.trim() || null);
          setEditing(false);
        }}
      />
      {evidence.length === 0 && (
        <p className="text-sm text-muted-foreground">This finding holds no evidence record.</p>
      )}
      {shown.map((g) => (
        <FileBlock key={g.key} repo={repo} group={g} root={root} />
      ))}
      {listed.length > 0 && (
        <Disclosure
          open={moreFiles}
          onToggle={() => setMoreFiles((on) => !on)}
          controls={listId}
          label={
            moreFiles
              ? `Hide the ${fmtCount(listed.length, "other file", "other files")}`
              : `Show ${fmtCount(listed.length, "more file", "more files")}`
          }
        />
      )}
      {listed.length > 0 && moreFiles && (
        <div id={listId} className="overflow-hidden rounded-lg border bg-card">
          <p className="border-b bg-muted/50 px-3 py-2 font-mono text-[11px] text-muted-foreground">
            Open a file to read its lines.
          </p>
          <ul className="divide-y">
            {listed.map((g) => {
              const open = opened.has(g.key);
              return (
                <li key={g.key}>
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() =>
                      setOpened((prev) => {
                        const next = new Set(prev);
                        if (open) next.delete(g.key);
                        else next.add(g.key);
                        return next;
                      })
                    }
                    className={cn(
                      "flex w-full min-w-0 items-baseline gap-2 px-3 py-2 text-left font-mono text-xs hover:bg-muted/40",
                      FOCUS,
                    )}
                  >
                    <ChevronRight
                      className={cn(
                        "size-3.5 shrink-0 self-center text-muted-foreground transition-transform",
                        open && "rotate-90",
                      )}
                      aria-hidden
                    />
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      {g.path}
                      <span className="text-accent">:{rangesText(g.records)}</span>
                      <span className="font-sans text-muted-foreground">
                        {" "}
                        · {rolesText(g.records)}
                      </span>
                    </span>
                  </button>
                  {open && (
                    <div className="px-3 pb-3">
                      <FileBlock repo={repo} group={g} root={root} />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {commitCount > 0 && (
        <Disclosure
          open={showCommits}
          onToggle={() => setShowCommits((on) => !on)}
          controls={commitsId}
          label={
            showCommits
              ? "Hide the commits"
              : `Show the ${fmtCount(commitCount, "commit", "commits")}`
          }
        />
      )}
      {commitCount > 0 && showCommits && (
        <div id={commitsId} className="flex flex-col gap-3">
          {commits.map((ev) => (
            <CommitsBlock key={ev.id} repo={repo} ev={ev} />
          ))}
        </div>
      )}
    </section>
  );
}

const fmtCount = (n: number, one: string, many: string) =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** One closed control that opens the rest of the evidence. */
function Disclosure({
  open,
  onToggle,
  controls,
  label,
}: {
  open: boolean;
  onToggle: () => void;
  controls: string;
  label: string;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      className={cn(
        "inline-flex items-center gap-1.5 self-start rounded-md border bg-card px-3 py-1.5 text-sm hover:bg-muted",
        FOCUS,
      )}
    >
      <ChevronRight
        className={cn("size-3.5 text-muted-foreground transition-transform", open && "rotate-90")}
        aria-hidden
      />
      {label}
    </button>
  );
}

function CloneFolder({
  repoId,
  root,
  editing,
  onEdit,
  onSave,
}: {
  repoId: string;
  root: string | null;
  editing: boolean;
  onEdit: (on: boolean) => void;
  onSave: (value: string) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(root ?? "");
  useEffect(() => {
    if (editing) setDraft(root ?? "");
  }, [editing, root]);
  if (!editing) {
    return (
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <FolderOpen className="size-3.5" aria-hidden />
        {root ? (
          <>
            Editor links open files in <span className="font-mono text-foreground">{root}</span>
          </>
        ) : (
          <>Editor links need the folder of your own clone of {repoId}.</>
        )}
        <button
          type="button"
          onClick={() => onEdit(true)}
          className={cn(
            "rounded-sm font-medium text-foreground underline-offset-2 hover:underline",
            FOCUS,
          )}
        >
          {root ? "Change" : "Set clone folder"}
        </button>
      </p>
    );
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSave(draft);
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2 text-xs">
      <label htmlFor={id} className="text-muted-foreground">
        Clone folder
      </label>
      <input
        id={id}
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="/home/you/src/project"
        spellCheck={false}
        className={cn(
          "min-w-0 flex-1 rounded-md border bg-card px-2 py-1 font-mono text-xs sm:max-w-sm",
          FOCUS,
        )}
      />
      <button
        type="submit"
        className={cn(
          "rounded-md border bg-ink px-2.5 py-1 font-medium text-ink-foreground",
          FOCUS,
        )}
      >
        Save
      </button>
      <button
        type="button"
        onClick={() => onEdit(false)}
        className={cn("rounded-md border px-2.5 py-1 font-medium hover:bg-card", FOCUS)}
      >
        Cancel
      </button>
      <span className="basis-full text-[11px] text-muted-foreground">
        Kept in this browser only. The bundle holds no local path.
      </span>
    </form>
  );
}

function FileBlock({
  repo,
  group,
  root,
}: {
  repo: RepoBundle;
  group: FileGroup;
  root: string | null;
}) {
  const first = group.records.find((r) => r.startLine !== null) ?? group.records[0]!;
  const file = group.path.split("/").pop() ?? group.path;
  const dir = group.path.slice(0, group.path.length - file.length);
  const host = hostLink(repo, group.path, first.startLine, first.endLine);
  const editor = editorLink(root, group.path, first.startLine);
  return (
    <figure className="overflow-hidden rounded-lg border bg-card">
      <figcaption className="flex flex-col gap-2 border-b bg-muted/50 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 font-mono text-xs [overflow-wrap:anywhere]">
          <span className="text-muted-foreground" title={dir}>
            {dir.length > 48 ? `…${dir.slice(-46)}` : dir}
          </span>
          <span className="font-semibold text-foreground">{file}</span>
          <span className="text-accent">:{rangesText(group.records)}</span>
          <span className="ml-2 font-sans text-muted-foreground">· {rolesText(group.records)}</span>
        </div>
        <div className="flex shrink-0 items-center gap-3 text-xs">
          {host && repo.host && (
            <a href={host} target="_blank" rel="noreferrer" className={linkCls}>
              <ExternalLink className="size-3.5" aria-hidden />
              {hostName(repo.host)} @ {repo.endSha.slice(0, 7)}
            </a>
          )}
          {editor && (
            <a href={editor} className={linkCls}>
              <SquareCode className="size-3.5" aria-hidden />
              Editor
            </a>
          )}
        </div>
      </figcaption>
      {group.blobSha ? (
        <FileCode repo={repo} blobSha={group.blobSha} records={group.records} />
      ) : (
        <p className="px-3 py-3 text-xs text-muted-foreground">
          The bundle holds no copy of this file. Use the links above to read it.
        </p>
      )}
    </figure>
  );
}

type Row = { kind: "line"; n: number; hl: boolean } | { kind: "gap"; from: number; to: number };

/** The excerpt windows around each cited range, merged where they touch. */
function windowsOf(records: Evidence[], total: number, step: number): [number, number][] {
  const ctx = CONTEXT + step * MORE;
  const cap = RANGE_CAP + step * MORE * 2;
  const raw = records
    .filter((r) => r.startLine !== null)
    .map((r): [number, number] => {
      const s = r.startLine!;
      const e = Math.min(r.endLine ?? s, s + cap - 1);
      return [Math.max(1, s - ctx), Math.min(total, e + ctx)];
    })
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: [number, number][] = [];
  for (const w of raw) {
    const last = out[out.length - 1];
    if (last && w[0] <= last[1] + 2) last[1] = Math.max(last[1], w[1]);
    else out.push([...w]);
  }
  return out;
}

function FileCode({
  repo,
  blobSha,
  records,
}: {
  repo: RepoBundle;
  blobSha: string;
  records: Evidence[];
}) {
  const loaded = useLoaded(() => loadEvidenceCode(repo, blobSha), `${repo.id}/${blobSha}`);
  const [step, setStep] = useState(0);
  const [whole, setWhole] = useState(false);
  const code = loaded.state === "ready" ? loaded.value : null;
  const lines = code ? splitLines(code.text) : [];
  const total = lines.length;
  const windows: [number, number][] =
    whole || total === 0 ? [[1, total]] : windowsOf(records, total, step);
  const windowKey = windows.map((w) => w.join("-")).join(",");
  const [tokens, setTokens] = useState<Map<number, ThemedToken[]>>(() => new Map());

  useEffect(() => {
    if (!code) return;
    let current = true;
    Promise.all(
      windows.map(([from, to]) =>
        tokenizeRange(blobSha, code.text, code.language, from, to).then(
          (t) => [from, t] as const,
          () => [from, null] as const,
        ),
      ),
    ).then((parts) => {
      if (!current) return;
      const map = new Map<number, ThemedToken[]>();
      for (const [from, t] of parts) t?.forEach((line, i) => map.set(from + i, line));
      setTokens(map);
    });
    return () => {
      current = false;
    };
    // `windowKey` stands for `windows`, which is rebuilt on every render.
  }, [code, blobSha, windowKey]);

  if (loaded.state === "loading") {
    return (
      <p className="px-3 py-3 font-mono text-xs text-muted-foreground">Loading the cited lines…</p>
    );
  }
  if (loaded.state === "failed") {
    return (
      <p className="px-3 py-3 text-xs text-muted-foreground">
        The cited file could not be read from the bundle: {loaded.why}
      </p>
    );
  }

  const cited = (n: number) =>
    records.some(
      (r) => r.startLine !== null && n >= r.startLine && n <= (r.endLine ?? r.startLine),
    );
  const rows: Row[] = [];
  windows.forEach(([from, to], i) => {
    const prevEnd = i === 0 ? 0 : windows[i - 1]![1];
    if (from > prevEnd + 1) rows.push({ kind: "gap", from: prevEnd + 1, to: from - 1 });
    for (let n = from; n <= to; n++) rows.push({ kind: "line", n, hl: cited(n) });
  });
  const lastEnd = windows.length ? windows[windows.length - 1]![1] : 0;
  if (lastEnd < total) rows.push({ kind: "gap", from: lastEnd + 1, to: total });
  const partial = rows.some((r) => r.kind === "gap");

  return (
    <>
      <div className="cx-code">
        <pre>
          <code>
            {rows.map((r) =>
              r.kind === "gap" ? (
                <span
                  key={`gap-${r.from}`}
                  className="line text-[11px] text-muted-foreground"
                  data-n="⋯"
                >
                  {r.from === r.to ? `line ${r.from}` : `lines ${r.from}–${r.to}`} not shown
                  {cited(r.from) && " · the cited range continues"}
                </span>
              ) : (
                <span key={r.n} className={cn("line", r.hl && "hl")} data-n={r.n}>
                  {tokens.get(r.n)
                    ? tokens.get(r.n)!.map((t, j) => (
                        <span key={j} style={tokenStyle(t)}>
                          {t.content}
                        </span>
                      ))
                    : lines[r.n - 1] || " "}
                </span>
              ),
            )}
          </code>
        </pre>
      </div>
      {partial && (
        <div className="flex flex-wrap items-center gap-3 border-t px-3 py-2 text-xs">
          <button
            type="button"
            onClick={() => setStep((s) => s + 1)}
            className={cn(
              "rounded-sm font-medium text-foreground underline-offset-2 hover:underline",
              FOCUS,
            )}
          >
            Show more lines
          </button>
          <button
            type="button"
            onClick={() => setWhole(true)}
            className={cn(
              "rounded-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline",
              FOCUS,
            )}
          >
            Show the whole file ({total.toLocaleString("en-US")} lines)
          </button>
        </div>
      )}
    </>
  );
}

function CommitsBlock({ repo, ev }: { repo: RepoBundle; ev: Evidence }) {
  const base = repo.host ? repo.host.replace(/\/+$/, "") : null;
  const [all, setAll] = useState(false);
  const commits = all ? ev.commits : ev.commits.slice(0, COMMITS_SHOWN);
  return (
    <figure className="overflow-hidden rounded-lg border bg-card">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/50 px-3 py-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-mono">
          <GitCommitHorizontal className="size-3.5 text-muted-foreground" aria-hidden />
          {ev.commits.length} {ev.commits.length === 1 ? "commit" : "commits"}
          <span className="font-sans text-muted-foreground">· {ev.role}</span>
        </span>
        {!base && (
          <span className="text-muted-foreground">
            No public host: open the commits in your clone.
          </span>
        )}
      </figcaption>
      <ul className="grid gap-x-6 gap-y-1 px-3 py-3 font-mono text-xs sm:grid-cols-2 xl:grid-cols-3">
        {commits.map((sha) => (
          <li key={sha}>
            {base ? (
              <a
                href={`${base}/commit/${sha}`}
                target="_blank"
                rel="noreferrer"
                className={cn(linkCls, "text-foreground")}
                title={sha}
              >
                <ExternalLink className="size-3" aria-hidden />
                {sha.slice(0, 10)}
              </a>
            ) : (
              <span title={sha}>{sha.slice(0, 10)}</span>
            )}
          </li>
        ))}
      </ul>
      {ev.commits.length > COMMITS_SHOWN && (
        <div className="border-t px-3 py-2 text-xs">
          <button
            type="button"
            aria-expanded={all}
            onClick={() => setAll((on) => !on)}
            className={cn(
              "rounded-sm font-medium text-foreground underline-offset-2 hover:underline",
              FOCUS,
            )}
          >
            {all ? `Show the first ${COMMITS_SHOWN}` : `Show all ${ev.commits.length} commits`}
          </button>
        </div>
      )}
    </figure>
  );
}
