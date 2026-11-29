"""Stage 5: Analyze. Command: `codexray analyze`.

Spec: spec.md §9, §12.

Checks every decision against the map on every snapshot, finds where the architecture is
under pressure, and measures change over time. All of it is queries and arithmetic.

Reads:   snapshots, snapshot_files, nodes, edges, links, functions (Stages 1 to 3);
         commits, file_changes for change pressure; rules/<repo_id>.yaml if present.
Writes:  decision_checks, candidate_findings, yardsticks, module_order
         (core/schema/05_analyze.sql), and decisions.yaml in the run folder.
Settings: settings/analyze.yaml; the ranking window from settings/report.yaml.
AI:      none.

Decisions are the reviewed rules from `rules/<repo_id>.yaml` plus the computed ones
(measured habits at the end snapshot, and the universal rule). A rules-file decision wins
over a computed one with the same id. The bonus is this stage on two snapshots, so
nothing here assumes the snapshot is END.

Done when (spec.md §9.7):
  - every gate has been checked on all three repos and no finding type is tuned to one;
  - history-based types have been run with full history on all three.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from codexray.core.runs import RunPaths

LANE = "analyze"
SPEC = "§9, §12"
RULES_DIR = Path("rules")
TABLES = ("decision_checks", "candidate_findings", "yardsticks", "module_order", "hotspots")


def run(run: RunPaths, settings: dict[str, Any], rules_dir: Path = RULES_DIR) -> None:
    """Entry point called by the command line. Safe to re-run: it replaces its own rows."""
    from codexray.analyze.checks import check_rows
    from codexray.analyze.findings import History, structural_findings
    from codexray.analyze.history_findings import Change, history_findings
    from codexray.analyze.snapshot import load_snapshot, snapshot_list
    from codexray.analyze.yardsticks import order_rows, ordered_modules, yardstick_rows
    from codexray.core import db
    from codexray.core.contracts import Manifest
    from codexray.core.errors import CodeXrayError
    from codexray.core.runs import compute_rules_hash, write_json, write_text_atomic
    from codexray.decisions.registry import computed_decisions, dump_decisions, load_decisions

    analyze = settings["analyze"]
    con = db.connect(run.db)
    try:
        repos = [r[0] for r in con.execute("SELECT DISTINCT repo FROM snapshots").fetchall()]
        if len(repos) != 1:
            raise CodeXrayError(
                f"expected one repository in {run.db}, found {len(repos)}; run `codexray ingest`"
            )
        repo = repos[0]
        snapshots = one_per_commit(snapshot_list(con, repo))
        maps = [load_snapshot(con, repo, sha, when, role, analyze) for when, sha, role in snapshots]
        if not any(m.files for m in maps):
            raise CodeXrayError("the map is empty; run `codexray model` first")
        end = next((m for m in reversed(maps) if m.role == "end"), maps[-1])

        rules_path = rules_dir / f"{run.repo_id}.yaml"
        reviewed = [d for d in load_decisions(rules_path) if d.reviewed]
        computed = computed_decisions(con, repo, end.sha, analyze, repo_id=run.repo_id)
        decisions = {d.id: d for d in computed}
        decisions.update({d.id: d for d in reviewed})
        chosen = sorted(decisions.values(), key=lambda d: d.id)
        write_text_atomic(run.decisions, dump_decisions(chosen))
        if run.manifest.is_file():
            manifest = Manifest.model_validate(json.loads(run.manifest.read_text(encoding="utf-8")))
            rules_hash = (
                compute_rules_hash(rules_path.read_text(encoding="utf-8"))
                if rules_path.is_file()
                else None
            )
            if manifest.rules_hash != rules_hash:
                manifest = manifest.model_copy(update={"rules_hash": rules_hash})
                write_json(run.manifest, manifest.model_dump(mode="json", by_alias=True))

        changes = [
            Change(path, sha, when, not (bot or noise or label))
            for path, sha, when, bot, noise, label in con.execute(
                "SELECT f.canonical_path, c.sha, c.committer_date, c.is_bot, c.is_noise, "
                "c.restructuring_label FROM file_changes f "
                "JOIN commits c ON c.repo = f.repo AND c.sha = f.sha "
                "WHERE c.repo = ? AND f.canonical_path <> '<deleted>' ORDER BY 1, 2",
                [repo],
            ).fetchall()
        ]
        history = History(tuple((c.path, c.sha, c.when) for c in changes if c.counted))

        check_table, results = check_rows(chosen, maps, analyze["status"])
        rows: dict[str, list[dict[str, Any]]] = {name: [] for name in TABLES}
        rows["decision_checks"] = check_table
        for smap in (m for m in maps if m.files):  # a snapshot without a map gets no rows
            order = ordered_modules(smap)
            here = [r for r in check_table if r["snapshot_sha"] == smap.sha]
            rows["yardsticks"] += yardstick_rows(smap, order, here)
            rows["module_order"] += order_rows(smap, order)
            rows["candidate_findings"] += structural_findings(
                smap, run.repo_id, chosen, results, history, settings
            )
            found, hotspots = history_findings(smap, run.repo_id, changes, history, settings)
            rows["candidate_findings"] += found
            rows["hotspots"] += hotspots

        for table in TABLES:
            _replace(con, table, repo, rows[table])
    finally:
        con.close()

    found = len(rows["candidate_findings"])
    print(
        f"analyze: {len(chosen)} decisions ({len(reviewed)} reviewed from {rules_path}), "
        f"{len(maps)} snapshots, {len(check_table)} checks, {found} candidate findings, "
        f"{len(rows['hotspots'])} hotspots"
    )


def one_per_commit(snapshots: list[tuple[Any, str, str]]) -> list[tuple[Any, str, str]]:
    """One snapshot date per commit, oldest first.

    In a quiet stretch two snapshot dates can fall on the same commit. They hold the same
    code, and every table here is keyed by commit, so the commit is checked once: under the
    date with a role (the end, then the sponsor date) before a plain quarter, else the latest.
    """
    from codexray.repository.snapshots import ROLE_QUARTER, ROLE_SPONSOR

    weight = {ROLE_QUARTER: 2, ROLE_SPONSOR: 1}

    def preference(snap: tuple[Any, str, str]) -> tuple[int, int]:
        return weight.get(snap[2], 0), -snap[0].toordinal()

    best: dict[str, tuple[Any, str, str]] = {}
    for snap in snapshots:
        held = best.get(snap[1])
        best[snap[1]] = snap if held is None else min(held, snap, key=preference)
    return sorted(best.values())


def _replace(con: Any, table: str, repo: str, rows: list[dict[str, Any]]) -> None:
    """Replace this repo's rows in one table, inserting in a fixed order."""
    con.execute(f'DELETE FROM "{table}" WHERE repo = ?', [repo])
    if not rows:
        return
    columns = list(rows[0])

    def cell(value: Any) -> Any:
        if isinstance(value, list | dict):
            return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
        return value

    ordered = sorted(rows, key=lambda r: json.dumps(r, sort_keys=True, default=str))
    marks = ", ".join("?" for _ in columns)
    con.executemany(
        f'INSERT INTO "{table}" ({", ".join(columns)}) VALUES ({marks})',
        [[cell(r[c]) for c in columns] for r in ordered],
    )
