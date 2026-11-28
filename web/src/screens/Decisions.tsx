// Screen 1, the opening screen (spec.md §10.2): decisions first, then what to fix first.
// This is a plain first version that proves the data path. The designed version follows
// the prototype linked from CONTRIBUTING.md.
import { useSearchParams } from "react-router";
import { Status } from "../components/Status";
import type { Decision, DecisionCheck, Evidence, Finding } from "../contracts/generated";
import type { Bundle } from "../data/bundle";

export function verdictSentence(decisions: Decision[], checksAtEnd: DecisionCheck[]): string {
  const checkable = decisions.filter((decision) => decision.shape !== null).length;
  const holding = checksAtEnd.filter((check) => check.status === "holding").length;
  if (checkable === 0) return "No checkable decisions were found.";
  return `${holding} of ${checkable} checkable decisions ${holding === 1 ? "is" : "are"} holding.`;
}

function sourceText(decision: Decision): string {
  const { kind, path, lines } = decision.source;
  if (!path) return kind;
  return lines ? `${kind}: ${path}:${lines[0]}-${lines[lines.length - 1]}` : `${kind}: ${path}`;
}

function evidenceText(evidence: Evidence): string {
  if (evidence.kind === "commits") return `${evidence.commits.length} commit(s)`;
  const { path, start_line: start, end_line: end } = evidence;
  return start === end ? `${path}:${start}` : `${path}:${start}-${end}`;
}

export function Decisions({ bundle }: { bundle: Bundle }) {
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("finding");

  const { decisions, checks } = bundle.decisions;
  const atEnd = new Map(
    checks
      .filter((check) => check.snapshot_sha === bundle.index.end_sha)
      .map((check) => [check.decision_id, check]),
  );
  const findings = bundle.findings.findings;
  const selected = findings.find((finding) => finding.id === selectedId);

  return (
    <>
      <h1 className="verdict">{verdictSentence(decisions, [...atEnd.values()])}</h1>

      <h2 className="section-title">Decisions</h2>
      <table>
        <thead>
          <tr>
            <th>Decision</th>
            <th>Source</th>
            <th>Status</th>
            <th className="num">Exceptions</th>
            <th className="num">Conformance</th>
          </tr>
        </thead>
        <tbody>
          {decisions.map((decision) => {
            const check = atEnd.get(decision.id);
            return (
              <tr key={decision.id}>
                <td>{decision.statement}</td>
                <td className="mono muted">{sourceText(decision)}</td>
                <td>
                  {check ? (
                    <Status status={check.status} />
                  ) : (
                    <span className="muted">Written, not machine-checkable</span>
                  )}
                </td>
                <td className={`num ${check && check.exceptions > 0 ? "exceptions--some" : ""}`}>
                  {check ? check.exceptions : ""}
                </td>
                <td className="num">{check ? `${(check.conformance * 100).toFixed(1)}%` : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <h2 className="section-title">Fix first</h2>
      <table>
        <thead>
          <tr>
            <th className="num">#</th>
            <th>Finding</th>
            <th>Type</th>
            <th className="num">Priority</th>
          </tr>
        </thead>
        <tbody>
          {findings.map((finding) => (
            <tr
              key={finding.id}
              className="finding-row"
              aria-selected={finding.id === selectedId}
              onClick={() => setParams({ finding: finding.id })}
            >
              <td className="num">{finding.priority.rank}</td>
              <td>
                <button type="button">{finding.title}</button>
              </td>
              <td className="muted">{finding.type}</td>
              <td className="num">{finding.priority.score.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {selected && <FindingDetail finding={selected} />}
    </>
  );
}

function FindingDetail({ finding }: { finding: Finding }) {
  const judgement = finding.judgement;
  return (
    <section className="detail" aria-label="Selected finding">
      {judgement && (
        <p>
          <span className="badge">{judgement.status === "ai" ? "AI" : "Computed"}</span>
          {judgement.claim} {judgement.fix.text}
        </p>
      )}
      <ul>
        {finding.evidence.map((evidence) => (
          <li key={evidence.id}>
            <span className="mono">{evidenceText(evidence)}</span>{" "}
            <span className="muted">{evidence.role}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
