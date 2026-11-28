// What changed between the two dates, each labelled planned (with its basis) or "no
// stated intent". Drift is not automatically bad (spec.md §12.3), so nothing is labelled
// worse by default.
import { Link } from "react-router";
import { Badge } from "../../components/Badge";
import type { StructuralChange } from "../../contracts/generated";
import { viewLink } from "../../data/view";

const KIND: Record<StructuralChange["kind"], string> = {
  restructuring: "Restructuring",
  link_added: "Link added",
  link_removed: "Link removed",
  module_added: "Module added",
  module_removed: "Module removed",
};

const BASIS: Record<NonNullable<StructuralChange["basis"]>, string> = {
  same_code_old_layout: "same code under the old layout",
  restructuring_commit: "restructuring commit",
  decision_document: "decision document",
  pr_goal: "stated goal of the pull request",
};

export function Changes({ changes, repoId }: { changes: StructuralChange[]; repoId: string }) {
  if (changes.length === 0) {
    return <p className="muted small">No structural change between the two dates.</p>;
  }
  return (
    <ol className="changes">
      {changes.map((change) => (
        <li key={change.id} className="change">
          <div className="change__head">
            <span className="tag">{KIND[change.kind]}</span>
            <span className={`intent intent--${change.label}`}>
              {change.label === "planned" ? "Planned" : "No stated intent"}
            </span>
          </div>
          <p className="change__title">
            <Badge origin={change.source === "ai" ? "ai" : "computed"} />
            {change.title}
          </p>
          <p className="muted small">
            {change.label === "planned"
              ? change.basis
                ? `Basis: ${BASIS[change.basis]}.`
                : "Marked planned; no basis was recorded."
              : "No restructuring commit, decision document or stated pull request goal explains it."}
          </p>
          {change.evidence.length > 0 && (
            <ul className="change__evidence">
              {change.evidence.map((e) => {
                const where =
                  e.kind === "commits"
                    ? `${e.commits.length} commit${e.commits.length === 1 ? "" : "s"}`
                    : e.start_line === e.end_line
                      ? `${e.path}:${e.start_line}`
                      : `${e.path}:${e.start_line}-${e.end_line}`;
                const linkable =
                  e.kind === "lines" && e.blob_sha && e.start_line !== null && e.end_line !== null;
                return (
                  <li key={e.id}>
                    {linkable ? (
                      <Link
                        className="change__ref"
                        to={viewLink(repoId, "code", {
                          at: `${e.blob_sha}:${e.start_line}-${e.end_line}`,
                        })}
                      >
                        <span className="mono">{where}</span>
                        <span className="muted small">{e.role}</span>
                      </Link>
                    ) : (
                      <span className="change__ref">
                        <span className="mono">{where}</span>
                        <span className="muted small">{e.role}</span>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </li>
      ))}
    </ol>
  );
}
