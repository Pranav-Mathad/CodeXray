// Evidence records (spec.md §4.4) as short, linked references: a commit hash or "path:lines".
import { FOCUS, cn } from "../../components/cx/cn";
import { commitLink, hostLink } from "../../cx/meta";
import type { Evidence, RepoBundle } from "../../cx/types";

const refCls = cn(
  "rounded-sm font-mono text-[11px] text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground",
  FOCUS,
);

function Ref({ href, title, children }: { href: string | null; title: string; children: string }) {
  return href ? (
    <a href={href} target="_blank" rel="noreferrer" className={refCls} title={title}>
      {children}
    </a>
  ) : (
    <span className="font-mono text-[11px] text-foreground" title={title}>
      {children}
    </span>
  );
}

/** "path:12-18", linked to the host at the evidence's own snapshot commit. */
export function lineRef(e: Evidence): string {
  if (!e.path) return "";
  if (e.startLine === null) return e.path;
  return e.endLine !== null && e.endLine !== e.startLine
    ? `${e.path}:${e.startLine}-${e.endLine}`
    : `${e.path}:${e.startLine}`;
}

export function EvidenceList({
  repo,
  evidence,
  className,
}: {
  repo: RepoBundle;
  evidence: Evidence[];
  className?: string;
}) {
  if (evidence.length === 0) return null;
  return (
    <ul className={cn("flex flex-col gap-1", className)}>
      {evidence.map((e) => (
        <li
          key={e.id}
          className="text-xs leading-relaxed text-muted-foreground [overflow-wrap:anywhere]"
        >
          {e.kind === "lines" && e.path ? (
            <>
              <Ref
                href={hostLink(
                  { host: repo.host, endSha: e.snapshotSha },
                  e.path,
                  e.startLine,
                  e.endLine,
                )}
                title={`At commit ${e.snapshotSha}`}
              >
                {lineRef(e)}
              </Ref>
              {e.role && <> · {e.role}</>}
            </>
          ) : (
            <>
              {e.commits.map((sha, i) => (
                <span key={sha}>
                  {i > 0 && ", "}
                  <Ref href={commitLink(repo, sha)} title={sha}>
                    {sha.slice(0, 7)}
                  </Ref>
                </span>
              ))}
              {e.role && <> · {e.role}</>}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
