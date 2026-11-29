"""Stage 7: Rank and explain. Command: `codexray report`.

Spec: spec.md §11.

Ranks findings by arithmetic alone, writes findings.json and builds the web bundle. The
AI has no influence on order, and the result is complete with no AI call.

Reads:   candidate_findings, decision_checks, yardsticks, module_order, hotspots
         (Stage 5); nodes, edges, links (Stage 3); commits, file_changes,
         structural_events, snapshot_files, line_origin (Stage 1); parse_coverage
         (Stage 2); decisions.yaml; from Stage 6 when present: the AI judgements in
         judgements/, the fix simulation per finding in judgements/simulations.json,
         the module descriptions in judgements/descriptions.json, usage.json and
         simulation_batch.json; robustness.json when present.
Writes:  findings.json and ARCHITECTURE_RULES.md (the reviewed rules in plain sentences)
         in the run folder, and web/ holding index.json, findings.json,
         decisions.json, map.json, layouts.json, before_after.json, report.json and
         code/<blob_sha>.json.
Settings: settings/report.yaml.
AI:      none.

`assemble.py` builds the ranked findings, `bundle.py` the bundle files,
`before_after.py` the before-and-after file and its labelled changes, and
`line_shares.py` the shares of lines by origin that both show. The bundle is the
contract with the web app: every file is a record from `core.contracts`.
`make bundle REPO=<id>` copies it into the web app.
"""

from __future__ import annotations

import json
from typing import Any

from codexray.core import contracts, db, runs
from codexray.core.errors import CodeXrayError
from codexray.core.runs import RunPaths
from codexray.decisions import registry
from codexray.model.rollup import load_tree
from codexray.report import assemble, before_after, bundle, exports, line_shares
from codexray.repository import CLONES_DIR

LANE = "report"
SPEC = "§11"
EXPORT_RULES = "ARCHITECTURE_RULES.md"  # next to decisions.yaml (spec.md §11.5)
SIMULATIONS = "simulations.json"  # in judgements/, written by `codexray judge`
DESCRIPTIONS = "descriptions.json"  # in judgements/, written by `codexray judge`


def _with_simulations(
    findings: list[contracts.Finding], simulations: dict[str, contracts.Simulation]
) -> tuple[list[contracts.Finding], list[str]]:
    """Each finding with the fix simulation Stage 6 stored for it, and the limits to state.

    Stage 6 simulates the fix of every finding, so a finding without one, or a stored
    simulation without its finding, means the findings changed after `codexray judge`
    ran; both are counted in a "Report:" limit, never dropped quietly.
    """
    if not simulations:
        return findings, []
    ids = {finding.id for finding in findings}
    shown = [f.model_copy(update={"simulation": simulations.get(f.id)}) for f in findings]
    limits = []
    missing = sum(1 for f in findings if f.id not in simulations)
    if missing:
        limits.append(
            f"Report: {missing} of {len(findings)} findings have no stored fix simulation "
            "and are shown as not simulated; `codexray judge` simulates them."
        )
    unknown = sum(1 for finding_id in simulations if finding_id not in ids)
    if unknown:
        limits.append(
            f"Report: {unknown} stored fix simulations are for findings this report does "
            "not have and are not shown; `codexray judge` writes them again."
        )
    return shown, limits


def _load_manifest(run: RunPaths) -> contracts.Manifest:
    if not run.manifest.is_file() or not run.db.is_file():
        raise CodeXrayError(
            f"the run in {run.root} is not complete; run `codexray ingest` again first"
        )
    try:
        manifest = contracts.Manifest.model_validate(
            json.loads(run.manifest.read_text(encoding="utf-8"))
        )
    except ValueError as exc:
        raise CodeXrayError(f"{run.manifest} is not a valid manifest: {exc}") from exc
    if "model" not in manifest.coverage:
        raise CodeXrayError("this run has no map yet; run `codexray model` first")
    if not run.decisions.is_file():
        raise CodeXrayError("this run has not been analysed yet; run `codexray analyze` first")
    return manifest


def run(run: RunPaths, settings: dict[str, Any]) -> None:
    """Entry point called by the command line. Safe to re-run."""
    manifest = _load_manifest(run)
    repo = manifest.repo
    clone_dir = CLONES_DIR / run.repo_id
    if not clone_dir.is_dir():
        raise CodeXrayError(
            f"the clone {clone_dir} is missing; run `codexray ingest` from this folder first"
        )
    decisions = registry.load_decisions(run.decisions)
    by_id = {decision.id: decision for decision in decisions}
    cfg = settings["report"]["bundle"]

    con = db.connect(run.db, read_only=True)
    try:
        all_snapshots = assemble.snapshots(con, repo)
        end = next((s for s in all_snapshots if s.role == "end"), None)
        if end is None:
            raise CodeXrayError(f"the run has no END snapshot for {repo}")
        tree = load_tree(con, repo, end.sha)
        origin = line_shares.load(con, manifest, end.sha, settings)
        findings, ranked = assemble.assemble(
            con, manifest, settings, by_id, tree, end,
            assemble.load_ai_judgements(run.judgements), origin,
        )  # fmt: skip
        findings, judge_limits = _with_simulations(
            findings, assemble.load_simulations(run.judgements / SIMULATIONS)
        )

        date_of = {s.sha: s.date for s in all_snapshots}
        checks = [
            contracts.DecisionCheck(
                decision_id=row[0],
                snapshot_sha=row[1],
                snapshot_date=date_of[row[1]],
                opportunities=row[2],
                exceptions=row[3],
                conformance=row[4],
                exceptions_per_kloc=row[5],
                modules_covered=row[6],
                status=row[7],
            )  # fmt: skip
            for row in con.execute(
                "SELECT decision_id, snapshot_sha, opportunities, exceptions, conformance, "
                "exceptions_per_kloc, modules_covered, status FROM decision_checks "
                "WHERE repo = ? ORDER BY decision_id, snapshot_sha",
                [repo],
            ).fetchall()
            if row[1] in date_of
        ]
        checks.sort(key=lambda check: (check.decision_id, check.snapshot_date))

        # Finding evidence claims its blobs first, so a cell never shows one under another path.
        blob_paths: dict[str, str] = {}
        for finding in findings:
            for evidence in finding.evidence:
                if evidence.kind == "lines":
                    blob_paths.setdefault(evidence.blob_sha, evidence.path)
        map_limits: list[str] = []
        the_map = bundle.build_map(
            con, repo, end, tree, findings, cfg, blob_paths, origin, map_limits,
            ai_descriptions=assemble.load_descriptions(run.judgements / DESCRIPTIONS),
        )  # fmt: skip
        adoption = (manifest.coverage.get("adoption") or {}).get("detected_date")
        compared = before_after.build_before_after(
            con, repo, all_snapshots, end, the_map, adoption, decisions, settings,
            blob_paths, clone_dir,
        )  # fmt: skip
        report = bundle.build_report(
            con, run, manifest, end, settings, origin, compared.limits, map_limits,
            judge_limits,
        )  # fmt: skip
        cited = [e for f in findings for e in f.evidence]
        cited += [e for edge in the_map.edges for e in edge.refs]
        cited += [e for change in compared.file.changes for e in change.evidence]
        code = bundle.code_files(con, repo, end, clone_dir, cited)
    finally:
        con.close()

    findings_file = contracts.FindingsFile(findings=findings)
    records: dict[str, contracts.Record] = {
        "index.json": contracts.BundleIndex(
            repo_id=run.repo_id,
            repo=repo,
            host_url=bundle.host_url(manifest.repo_url),
            end_sha=manifest.end_sha,
            params_hash=manifest.params_hash,
            synthetic=False,
            snapshots=[
                contracts.SnapshotRef(date=s.date, sha=s.sha, role=s.role) for s in all_snapshots
            ],
            files=dict(bundle.FILES),
        ),
        bundle.FILES["findings"]: findings_file,
        bundle.FILES["decisions"]: contracts.DecisionsFile(decisions=decisions, checks=checks),
        bundle.FILES["map"]: the_map,
        bundle.FILES["layouts"]: bundle.build_layouts(findings, the_map, tree),
        bundle.FILES["before_after"]: compared.file,
        bundle.FILES["report"]: report,
    }
    records |= {f"code/{blob}.json": record for blob, record in code.items()}
    for name, record in records.items():
        try:
            type(record).model_validate(contracts.to_plain(record))
        except ValueError as exc:
            raise CodeXrayError(f"{name} is not a valid {type(record).__name__}: {exc}") from exc

    runs.write_json(run.findings, contracts.to_plain(findings_file))
    runs.write_text_atomic(run.root / EXPORT_RULES, exports.architecture_rules_md(decisions, repo))
    bundle.write(run, records)

    top = [place for place in ranked if place.in_top]
    by_type: dict[str, int] = {}
    for finding in findings:
        by_type[finding.type] = by_type.get(finding.type, 0) + 1
    print(
        f"{len(findings)} findings at END ({end.date}), {len(top)} in the list to fix first; "
        + ", ".join(f"{kind} {n}" for kind, n in sorted(by_type.items())),
        flush=True,
    )
    print(
        f"{len(decisions)} decisions, {len(checks)} checks over {len(all_snapshots)} snapshots",
        flush=True,
    )
    print(
        f"bundle: {len(the_map.nodes)} map nodes, {len(the_map.edges)} links between modules, "
        f"{len(code)} cited files",
        flush=True,
    )
    print(before_after.summary(compared), flush=True)
    print(f"written to {run.web.relative_to(run.runs_dir)}", flush=True)
