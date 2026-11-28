"""Stage 3: Model. The nested map. Command: `codexray model`.

Spec: spec.md §7.

Builds one connected, nested map per snapshot, with IDs that stay the same across dates
so two dates can be compared.

Reads:   snapshot_files, path_map (Stage 1); links, definitions, functions (Stage 2);
         the optional override file rules/<repo_id>.modules.yaml.
Writes:  nodes and edges (core/schema/03_model.sql), and the model record and limits in
         the run's manifest.
Settings: settings/model.yaml.
AI:      none.

Done when (spec.md §7.4):
  - the roll-up check passes at every level (a module link equals the sum of its contents);
  - IDs for unchanged things are identical across two snapshots of the same repo.

`modules.py` finds the modules, `build.py` writes nodes and edges, `rollup.py` rolls links
up the tree and holds the built-in check.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from codexray.core import contracts, db, runs
from codexray.core.errors import CodeXrayError
from codexray.core.runs import RunPaths
from codexray.model import build, modules, rollup

LANE = "model"
SPEC = "§7"
RULES_DIR = Path("rules")
LIMIT_PREFIX = "Model: "


def override_path(repo_id: str) -> Path:
    """Where a project's optional module override file lives (spec.md §7.2, rule 3)."""
    return RULES_DIR / f"{repo_id}.modules.yaml"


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
    if "parse" not in manifest.coverage:
        raise CodeXrayError("this run has not been parsed yet; run `codexray parse` first")
    return manifest


def _limits(end: build.SnapshotTree, off_map_end: int, override: bool) -> list[str]:
    found_by = {
        modules.BY_BUILD_UNITS: "each build unit is a module",
        modules.BY_FOLDERS: "modules are folders, found inside each build unit",
    }[end.rule]
    out = [
        f"Modules are found from paths alone, separately for every snapshot ({found_by} at "
        "END); a module that moves to another folder gets a new name and id.",
        "Only files read with a grammar and classed as production, test or generated code "
        f"are on the map; {off_map_end} links at END have an end outside it and are left out.",
        "Test files that are not inside a module's folder are in a stray group; tests are "
        "tagged and are meant to be left out of structure measurements.",
        "A file's id is its path at END. A file deleted before END keeps the path it had at "
        "the snapshot, so its id changes if it was renamed before it was deleted.",
        "Classes and functions are nodes directly under their file. Calls between functions "
        "are not established, so the map has no function-level links.",
    ]
    if override:
        out.append("The module map was adjusted by the project's module override file.")
    return [LIMIT_PREFIX + text for text in out]


def run(run: RunPaths, settings: dict[str, Any]) -> None:
    """Entry point called by the command line. Safe to re-run."""
    manifest = _load_manifest(run)
    repo = manifest.repo
    cfg = settings["model"]
    override = modules.load_override(override_path(run.repo_id))
    function_kind = settings["parse"]["concepts"]["definitions"]["top_level_function_kind"]

    con = db.connect(run.db)
    try:
        snapshots = con.execute(
            "SELECT snapshot_date, snapshot_sha, role FROM snapshots WHERE repo = ? "
            "ORDER BY snapshot_date, snapshot_sha",
            [repo],
        ).fetchall()
        if not snapshots:
            raise CodeXrayError(f"the run has no snapshots for {repo}; run `codexray ingest`")
        canonical = dict(
            con.execute(
                "SELECT historical_path, canonical_path FROM path_map WHERE repo = ?", [repo]
            ).fetchall()
        )

        print(f"building the map of {repo} at {len(snapshots)} snapshots", flush=True)
        trees: dict[str, build.SnapshotTree] = {}
        con.execute("BEGIN TRANSACTION")
        try:
            con.execute("DELETE FROM nodes WHERE repo = ?", [repo])
            con.execute("DELETE FROM edges WHERE repo = ?", [repo])
            build.create_files_table(con)
            for _date, sha, _role in snapshots:
                if sha in trees:
                    continue  # two dates on one commit share one map
                rows = con.execute(
                    "SELECT path, language, path_class, lines, blob_sha FROM snapshot_files "
                    "WHERE repo = ? AND snapshot_sha = ? ORDER BY path",
                    [repo, sha],
                ).fetchall()
                tree = build.build_snapshot(
                    repo, run.repo_id, sha, rows, canonical, cfg["modules"], override
                )
                build.load_rows(con, "nodes", build.NODE_COLUMNS, tree.nodes)
                build.load_rows(con, build.FILES_TABLE, build.FILE_COLUMNS, tree.files)
                tree.nodes, tree.files = [], []
                trees[sha] = tree
            build.write_classes_and_functions(con, repo, function_kind)
            build.write_edges(con, repo, int(cfg["edges"]["max_refs"]))
            off_map = build.links_off_the_map(con, repo)
            crossing = {sha: rollup.check(con, repo, sha) for sha in trees}
            _check_evidence(con, repo)
            con.execute(f"DROP TABLE {build.FILES_TABLE}")
            con.execute("COMMIT")
        except BaseException:
            con.execute("ROLLBACK")
            raise

        end_sha = next((sha for _d, sha, role in snapshots if role == "end"), snapshots[-1][1])
        levels_end = dict(
            con.execute(
                "SELECT level, count(*) FROM nodes WHERE repo = ? AND snapshot_sha = ? "
                "GROUP BY level ORDER BY level",
                [repo, end_sha],
            ).fetchall()
        )
        edges_end, lines_end = con.execute(
            "SELECT count(*), coalesce(sum(count), 0) FROM edges "
            "WHERE repo = ? AND snapshot_sha = ?",
            [repo, end_sha],
        ).fetchone()
        totals = {
            table: con.execute(f"SELECT count(*) FROM {table} WHERE repo = ?", [repo]).fetchone()[0]
            for table in ("nodes", "edges")
        }
        con.execute("CHECKPOINT")
    finally:
        con.close()

    end = trees[end_sha]
    record = {
        "rule_at_end": end.rule,
        "override_digest": override.digest if override else None,
        "rows": totals,
        "roll_up_check": f"passed at every level on {len(trees)} snapshots",
        "end": {
            "snapshot_sha": end_sha,
            "areas": end.areas,
            "modules": end.modules,
            "nodes_by_level": {level: int(n) for level, n in levels_end.items()},
            "files_by_kind": end.files_by_kind,
            "edges": int(edges_end),
            "link_lines": int(lines_end),
            "links_crossing_by_level": crossing[end_sha],
            "links_off_the_map": off_map.get(end_sha, 0),
            "file_ids_shared_by_two_paths": end.id_collisions,
        },
        "snapshots": [
            {
                "date": str(date),
                "snapshot_sha": sha,
                "rule": trees[sha].rule,
                "areas": len(trees[sha].areas),
                "modules": len(trees[sha].modules),
                "links_between_modules": crossing[sha]["module"],
            }
            for date, sha, _role in snapshots
        ],
    }
    kept = [limit for limit in manifest.limits if not limit.startswith(LIMIT_PREFIX)]
    updated = manifest.model_copy(
        update={
            "coverage": {**manifest.coverage, "model": record},
            "limits": kept + _limits(end, off_map.get(end_sha, 0), override is not None),
        }
    )
    contracts.Manifest.model_validate(contracts.to_plain(updated))
    runs.write_json(run.manifest, contracts.to_plain(updated))

    print(
        f"modules at END: {len(end.modules)} in {len(end.areas)} areas (rule: {end.rule}); "
        f"files on the map: {sum(end.files_by_kind.values())}",
        flush=True,
    )
    print(
        f"edges at END: {edges_end} between files, {lines_end} link lines, "
        f"{crossing[end_sha]['module']} of them between modules; "
        f"{off_map.get(end_sha, 0)} links left out (an end is not on the map)",
        flush=True,
    )
    print(f"roll-up check passed at every level on {len(trees)} snapshots", flush=True)
    print(f"model recorded in {run.manifest.relative_to(run.runs_dir)}", flush=True)


def _check_evidence(con: Any, repo: str) -> None:
    """Every edge must carry evidence a reader can open: validate a sample as records."""
    rows = con.execute(
        "SELECT id, count, refs FROM edges WHERE repo = ? ORDER BY snapshot_sha, id LIMIT 200",
        [repo],
    ).fetchall()
    for edge_id, count, raw in rows:
        refs = json.loads(raw) if isinstance(raw, str) else raw
        if not refs or len(refs) > count:
            raise CodeXrayError(f"edge {edge_id} has {len(refs or [])} evidence records")
        for ref in refs:
            contracts.Evidence.model_validate(ref)
