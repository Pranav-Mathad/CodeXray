"""The web bundle of one run: the static files the app loads (spec.md §10.1).

    index.json  findings.json  decisions.json  map.json  layouts.json
    before_after.json  report.json  code/<blob_sha>.json

Every file is a record from `core.contracts`, validated before it is written, and goes
through `runs.write_json`, so a second run gives the same bytes. Every evidence record in
the bundle is checked against the text of the blob it cites; evidence that does not
resolve to real lines fails the run. `before_after.json` is built in `before_after.py`.

`make bundle REPO=<id>` calls `main` here to copy a run's bundle into the web app.
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
from collections import defaultdict
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

import duckdb

from codexray.core import contracts as c
from codexray.core import runs
from codexray.core.errors import CodeXrayError
from codexray.model.rollup import Tree
from codexray.report import robustness
from codexray.report.assemble import Snapshot, module_of
from codexray.report.line_shares import LineOrigin, share
from codexray.repository import git

Pair = tuple[str, str]
FILES = {
    "findings": "findings.json",
    "decisions": "decisions.json",
    "map": "map.json",
    "layouts": "layouts.json",
    "before_after": "before_after.json",
    "report": "report.json",
}
WEB_BUNDLES = Path("web") / "public" / "bundles"


def host_url(repo_url: str) -> str | None:
    """The public address of the repository, or None when it was read from a local path."""
    if not repo_url.startswith(("http://", "https://")):
        return None
    return repo_url.removesuffix("/").removesuffix(".git")


def _production_links(
    con: duckdb.DuckDBPyConnection, repo: str, sha: str
) -> list[tuple[str, str, int, str, list[dict]]]:
    """Links between two production files: (source, target, link lines, rule, evidence)."""
    rows = con.execute(
        """
        SELECT e.src, e.dst, e.count, e.how, e.refs FROM edges e
        JOIN nodes a ON a.repo = e.repo AND a.snapshot_sha = e.snapshot_sha AND a.id = e.src
        JOIN nodes b ON b.repo = e.repo AND b.snapshot_sha = e.snapshot_sha AND b.id = e.dst
        WHERE e.repo = ? AND e.snapshot_sha = ? AND a.kind = 'production'
          AND b.kind = 'production' AND e.src <> e.dst
        ORDER BY a.path, b.path, e.how
        """,
        [repo, sha],
    ).fetchall()
    return [(s, d, int(n), how, json.loads(refs)) for s, d, n, how, refs in rows]


def module_counts(con: duckdb.DuckDBPyConnection, repo: str, sha: str, tree: Tree) -> dict:
    """Production link lines between different modules at one snapshot."""
    counts: dict[Pair, int] = defaultdict(int)
    for src, dst, count, _how, _refs in _production_links(con, repo, sha):
        a, b = tree.lift(src, "module"), tree.lift(dst, "module")
        if a != b:
            counts[(a, b)] += count
    return dict(counts)


def _changes_12m(con: duckdb.DuckDBPyConnection, repo: str, end_sha: str) -> dict[str, int]:
    """Non-bot commits in the 12 months before END, per path at END."""
    rows = con.execute(
        """
        WITH last AS (SELECT committer_date AS at FROM commits WHERE repo = $repo AND sha = $sha)
        SELECT f.canonical_path, count(DISTINCT f.sha)
        FROM file_changes f JOIN commits k ON k.repo = f.repo AND k.sha = f.sha, last
        WHERE f.repo = $repo AND NOT k.is_bot
          AND k.committer_date > last.at - INTERVAL 12 MONTH AND k.committer_date <= last.at
        GROUP BY 1
        """,
        {"repo": repo, "sha": end_sha},
    ).fetchall()
    return {path: int(n) for path, n in rows}


def build_map(
    con: duckdb.DuckDBPyConnection,
    repo: str,
    end: Snapshot,
    tree: Tree,
    findings: Sequence[c.Finding],
    cfg: Mapping[str, Any],
    blob_paths: dict[str, str],
    origin: LineOrigin,
    limits: list[str] | None = None,
    ai_descriptions: Mapping[str, c.NodeDescription] | None = None,
) -> c.MapFile:
    """`map.json`: the repo, its modules and files; links between modules; the numbers.

    `blob_paths` says under which path each cited blob is shown. Two files with the same
    content share one blob and one code file, so a cell keeps an evidence line only if it
    cites the blob under that path; the first path to cite a blob claims it. A "Report:"
    limit saying how many cells show fewer lines for that reason is added to `limits`.

    `share_after_2025_03` comes from line origin (`line_shares`): a file's lines with a
    recorded origin, and for a module all such lines of its files. Only production files
    have one, so other files show 0.

    A module with a description in `ai_descriptions` (job C, `source: "ai"`) shows it;
    every other module shows the computed one. A "Report:" limit says how many stored
    descriptions name no module on this map, which are not shown.
    """
    rows = con.execute(
        "SELECT id, level, path, kind, loc FROM nodes WHERE repo = ? AND snapshot_sha = ? "
        "AND level IN ('repo', 'module', 'file') ORDER BY id",
        [repo, end.sha],
    ).fetchall()
    root = next(row[0] for row in rows if row[1] == "repo")
    module_of_file = {row[0]: tree.lift(row[0], "module") for row in rows if row[1] == "file"}
    nodes = []
    for node_id, level, path, kind, loc in rows:
        parent = None if level == "repo" else root if level == "module" else module_of_file[node_id]
        if level == "module":
            path = node_id.split(":", 1)[1]  # a group that is not one folder shows its name
        nodes.append(
            c.Node(id=node_id, parent_id=parent, level=level, path=path, kind=kind, loc=int(loc))
        )
    path_of = {row[0]: row[2] for row in rows}
    file_by_path = {row[2]: row[0] for row in rows if row[1] == "file"}

    links_in: dict[str, int] = defaultdict(int)
    links_out: dict[str, int] = defaultdict(int)
    cell_count: dict[Pair, int] = defaultdict(int)
    cell_rules: dict[Pair, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    cell_refs: dict[Pair, list[dict]] = defaultdict(list)
    shared_blob: set[Pair] = set()  # cells that left out a line shown under another path
    keep = int(cfg["max_refs_per_cell"])
    for src, dst, count, how, refs in _production_links(con, repo, end.sha):
        links_out[src] += count
        links_in[dst] += count
        pair = (module_of_file[src], module_of_file[dst])
        if pair[0] == pair[1]:
            continue
        links_out[pair[0]] += count
        links_in[pair[1]] += count
        cell_count[pair] += count
        cell_rules[pair][how] += count
        for ref in refs:
            if len(cell_refs[pair]) >= keep:
                break
            if blob_paths.setdefault(ref["blob_sha"], ref["path"]) == ref["path"]:
                cell_refs[pair].append(ref)
            else:
                shared_blob.add(pair)

    short = [p for p in sorted(shared_blob) if len(cell_refs[p]) < min(cell_count[p], keep)]
    if short and limits is not None:
        limits.append(
            f"Report: {len(short)} of {len(cell_count)} grid cells show fewer example lines "
            f"than they have links, below the {keep} kept per cell: a file with the same "
            "content as a file already shown is shown under that one path, so its lines are "
            "not listed again."
        )
    edges = []
    for pair in sorted(cell_count):
        how = max(sorted(cell_rules[pair]), key=lambda rule: cell_rules[pair][rule])
        refs = [
            c.Evidence.model_validate({**ref, "id": f"E{i}"})
            for i, ref in enumerate(cell_refs[pair], 1)
        ]
        edges.append(
            c.Edge(
                id=f"{pair[0]}->{pair[1]}",
                src=pair[0],
                dst=pair[1],
                kind="uses",
                how=how,
                count=cell_count[pair],
                refs=refs,
            )
        )

    exceptions: dict[str, int] = defaultdict(int)
    for finding in findings:
        if finding.type not in cfg["exception_types"]:
            continue
        for evidence in finding.evidence:
            file_id = file_by_path.get(evidence.path or "")
            if file_id and evidence.role.startswith(cfg["offending_role_prefix"]):
                exceptions[file_id] += 1
                exceptions[module_of_file[file_id]] += 1

    changes = _changes_12m(con, repo, end.sha)
    files_in: dict[str, int] = defaultdict(int)
    changes_in: dict[str, int] = defaultdict(int)
    after_in: dict[str, int] = defaultdict(int)  # lines after the sponsor date, by node
    origin_in: dict[str, int] = defaultdict(int)  # lines with a recorded origin, by node
    for file_id, module in module_of_file.items():
        files_in[module] += 1
        changes_in[module] += changes.get(path_of[file_id], 0)
        after, known = origin.path_lines(path_of[file_id])
        for node_id in (file_id, module):
            after_in[node_id] += after
            origin_in[node_id] += known
    stats, descriptions = [], []
    using: dict[str, set[str]] = defaultdict(set)
    used_by: dict[str, set[str]] = defaultdict(set)
    for a, b in cell_count:
        using[a].add(b)
        used_by[b].add(a)
    for node in nodes:
        if node.level == "repo":
            continue
        is_module = node.level == "module"
        stats.append(
            c.NodeStats(
                node_id=node.id,
                files=files_in[node.id] if is_module else 1,
                loc=node.loc,
                links_in=links_in[node.id],
                links_out=links_out[node.id],
                changes_12m=changes_in[node.id] if is_module else changes.get(node.path, 0),
                exceptions=exceptions[node.id],
                share_after_2025_03=share(after_in[node.id], origin_in[node.id]),
            )
        )
        if is_module:
            text = (
                f"{files_in[node.id]} files and {node.loc} lines. Uses {len(using[node.id])} "
                f"other modules and is used by {len(used_by[node.id])}."
            )
            computed = c.NodeDescription(node_id=node.id, text=text, source="computed")
            descriptions.append((ai_descriptions or {}).get(node.id) or computed)

    modules = {node.id for node in nodes if node.level == "module"}
    unknown = sorted(set(ai_descriptions or {}) - modules)
    if unknown and limits is not None:
        limits.append(
            f"Report: {len(unknown)} stored module descriptions name no module on this map "
            "and are not shown; `codexray judge` writes them again."
        )
    order = [
        row[0]
        for row in con.execute(
            "SELECT module_id FROM module_order WHERE repo = ? AND snapshot_sha = ? "
            "ORDER BY position",
            [repo, end.sha],
        ).fetchall()
        if row[0] in modules
    ]
    order += sorted(modules - set(order))  # modules without links between modules come last
    return c.MapFile(
        snapshot_sha=end.sha, nodes=nodes, edges=edges, module_order=order,
        stats=stats, descriptions=descriptions,
    )  # fmt: skip


def build_layouts(findings: Sequence[c.Finding], the_map: c.MapFile, tree: Tree) -> c.LayoutsFile:
    """One close-up per finding: its modules on a circle, in grid order.

    `web/scripts/layout.mjs` replaces these positions when the bundle is installed.
    """
    position_in_order = {module: i for i, module in enumerate(the_map.module_order)}
    file_by_path = {n.path: n.id for n in the_map.nodes if n.level == "file"}
    layouts = []
    for finding in findings:
        modules = {module_of(tree, t.node_id) for t in finding.targets}
        modules |= {
            module_of(tree, file_by_path[e.path])
            for e in finding.evidence
            if e.path in file_by_path
        }
        modules.discard(None)
        if len(modules) == 1:
            (only,) = modules
            modules |= {e.dst for e in the_map.edges if e.src == only}
        ordered = sorted((m for m in modules if m in position_in_order), key=position_in_order.get)
        positions = []
        for i, node_id in enumerate(ordered):
            angle = 2 * math.pi * i / len(ordered) - math.pi / 2
            positions.append(
                c.Position(
                    node_id=node_id,
                    x=round(160.0 * math.cos(angle), 1) + 0.0,
                    y=round(160.0 * math.sin(angle), 1) + 0.0,
                )
            )
        layouts.append(c.CloseUpLayout(finding_id=finding.id, positions=positions))
    return c.LayoutsFile(layouts=layouts)


def build_report(
    con: duckdb.DuckDBPyConnection,
    run: runs.RunPaths,
    manifest: c.Manifest,
    end: Snapshot,
    settings: Mapping[str, Any],
    origin: LineOrigin,
    before_after_limits: Sequence[str] = (),
    map_limits: Sequence[str] = (),
    judge_limits: Sequence[str] = (),
) -> c.ReportFile:
    """`report.json`: yardsticks, weights, coverage, limits, hotspots and the AI usage ledger.

    `before_after_limits` are the limits of the before-and-after view (`before_after`),
    `map_limits` those of the map (`build_map`), `judge_limits` those of the stored
    Stage 6 output the report shows. The hotspots are the END snapshot's
    `hotspots` rows, highest z first, then by path, at most `bundle.max_hotspots` of them.
    The stability table comes from robustness.json when `make robustness` has measured it
    (`report.robustness`); it is empty until then.
    """
    repo, report = manifest.repo, settings["report"]
    hotspot_rows = con.execute(
        "SELECT node_id, path, recent, prior, z FROM hotspots WHERE repo = ? AND snapshot_sha = ? "
        "ORDER BY z DESC, path, node_id",
        [repo, end.sha],
    ).fetchall()
    max_hotspots = int(report["bundle"]["max_hotspots"])
    hotspots = [
        c.Hotspot(node_id=node_id, path=path, recent=int(recent), prior=float(prior), z=float(z))
        for node_id, path, recent, prior, z in hotspot_rows[:max_hotspots]
    ]
    units = report["bundle"]["yardstick_units"]
    yardsticks = [
        c.Yardstick(name=name, value=float(value), unit=units.get(name, ""))
        for name, value in con.execute(
            "SELECT name, value FROM yardsticks WHERE repo = ? AND snapshot_sha = ? ORDER BY name",
            [repo, end.sha],
        ).fetchall()
    ]
    coverage = []
    for language, read, unread, total, linked, outside, platform, unexplained in con.execute(
        "SELECT language, files_read, files_with_unread, imports_total, imports_linked, "
        "imports_outside, imports_platform, imports_unexplained FROM parse_coverage "
        "WHERE repo = ? AND snapshot_sha = ? ORDER BY language",
        [repo, end.sha],
    ).fetchall():
        coverage.append(
            c.CoverageRow(
                language=language,
                files_read=read,
                files_with_unread=unread,
                imports_linked_share=round(linked / total, 4) if total else 0.0,
                imports_outside_share=(
                    round((outside + (platform or 0)) / total, 4) if total else 0.0
                ),
                imports_unexplained=unexplained,
                link_agreement=None,
            )
        )
    batch = None
    if run.simulation_batch.is_file():
        batch = c.BatchSimulation.model_validate_json(run.simulation_batch.read_text("utf-8"))
    usage: dict[tuple[str, str], dict[str, float]] = defaultdict(lambda: defaultdict(float))
    if run.usage.is_file():
        for call in c.UsageFile.model_validate_json(run.usage.read_text("utf-8")).calls:
            row = usage[(call.job, call.model)]
            row["calls"] += 1
            row["cached_calls"] += call.served_from_cache
            for key in ("input_tokens", "output_tokens", "cached_input_tokens", "cost_usd"):
                row[key] += getattr(call, key)
    limits = [
        *manifest.limits,
        "Report: imports counted as outside the project include the language's own library.",
        *origin.limits(),
        "Report: exceptions per file count the evidence lines kept.",
        *map_limits,
        *judge_limits,
        *before_after_limits,
    ]
    if len(hotspot_rows) > len(hotspots):
        limits.append(
            f"Report: {len(hotspot_rows)} files are emerging hotspots at END; the "
            f"{len(hotspots)} with the highest z are listed."
        )
    if not any("does not show cause" in limit for limit in limits):
        limits.append(
            "Report: with three repositories and no comparison group, the before-and-after "
            "view describes what changed and does not show cause."
        )
    return c.ReportFile(
        yardsticks=yardsticks,
        weights={k: float(v) for k, v in report["ranking"]["weights"].items()},
        batch_simulation=batch,
        coverage=coverage,
        limits=limits,
        stability=robustness.stability_rows(run.robustness),
        usage=[
            c.UsageRow(
                job=job,
                model=model,
                calls=int(row["calls"]),
                cached_calls=int(row["cached_calls"]),
                input_tokens=int(row["input_tokens"]),
                output_tokens=int(row["output_tokens"]),
                cached_input_tokens=int(row["cached_input_tokens"]),
                cost_usd=round(row["cost_usd"], 6),
            )  # fmt: skip
            for (job, model), row in sorted(usage.items())
        ],
        hotspots=hotspots,
    )


def code_files(
    con: duckdb.DuckDBPyConnection,
    repo: str,
    end: Snapshot,
    clone_dir: Path,
    evidence: Sequence[c.Evidence],
) -> dict[str, c.CodeFile]:
    """The text of every cited blob, by blob id. Fails if a cited line does not exist."""
    wanted: dict[str, str] = {}
    for record in evidence:
        if record.kind == "lines":
            wanted.setdefault(record.blob_sha, record.path)
    language = dict(
        con.execute(
            "SELECT path, language FROM snapshot_files WHERE repo = ? AND snapshot_sha = ?",
            [repo, end.sha],
        ).fetchall()
    )
    files: dict[str, c.CodeFile] = {}
    for item in git.cat_file(clone_dir, sorted(wanted)):
        try:
            text = item.content.decode("utf-8")
        except (UnicodeDecodeError, AttributeError) as exc:
            raise CodeXrayError(
                f"cited file {wanted[item.object_id]} cannot be read as text: {exc}"
            ) from exc
        path = wanted[item.object_id]
        files[item.object_id] = c.CodeFile(
            blob_sha=item.object_id, path=path, language=language.get(path), text=text
        )
    for record in evidence:
        if record.kind != "lines":
            continue
        code = files.get(record.blob_sha)
        lines = len(code.text.splitlines()) if code else 0
        if code is None or record.end_line > lines:
            raise CodeXrayError(
                f"evidence {record.path}:{record.start_line}-{record.end_line} does not resolve "
                f"to real lines of blob {record.blob_sha} ({lines} lines)"
            )
    return files


def write(run: runs.RunPaths, records: Mapping[str, c.Record]) -> None:
    """Replace the run's `web/` folder with `records` (path inside the folder -> record)."""
    if run.web.exists():
        shutil.rmtree(run.web)
    for name in sorted(records):
        runs.write_json(run.web / name, c.to_plain(records[name]))


def bundle_list(bundles_dir: Path, first: Sequence[c.BundleListEntry] = ()) -> c.BundleList:
    """`bundles/index.json`: `first`, then every other bundle folder installed, by name."""
    entries = list(first)
    taken = {entry.repo_id for entry in entries}
    for index_path in sorted(bundles_dir.glob("*/index.json")):
        index = c.BundleIndex.model_validate_json(index_path.read_text("utf-8"))
        if index.repo_id not in taken and index_path.parent.name == index.repo_id:
            entries.append(
                c.BundleListEntry(
                    repo_id=index.repo_id, label=index.repo, path=f"{index.repo_id}/index.json"
                )
            )
    return c.BundleList(bundles=entries)


def install(repo_id: str, runs_dir: Path, bundles_dir: Path) -> Path:
    """Copy the current run's bundle into the web app and list it in `bundles/index.json`.

    The list is the synthetic bundles already listed, in their listed order, then every
    other installed bundle by folder name: the order `scripts/make_fixture_bundle.py`
    writes, whatever order bundles are installed in.
    """
    run = runs.current_run(runs_dir, repo_id)
    if not (run.web / "index.json").is_file():
        raise CodeXrayError(f"{run.web} holds no bundle; run `codexray report --repo {repo_id}`")
    target = bundles_dir / repo_id
    if target.exists():
        shutil.rmtree(target)
    shutil.copytree(run.web, target)
    list_path = bundles_dir / "index.json"
    kept = []
    if list_path.is_file():
        listed = c.BundleList.model_validate_json(list_path.read_text("utf-8")).bundles
        kept = [e for e in listed if e.repo_id != repo_id and _synthetic(bundles_dir / e.path)]
    runs.write_json(list_path, c.to_plain(bundle_list(bundles_dir, kept)))
    return target


def _synthetic(index_path: Path) -> bool:
    if not index_path.is_file():
        return False
    return c.BundleIndex.model_validate_json(index_path.read_text("utf-8")).synthetic


def main() -> None:
    parser = argparse.ArgumentParser(description="Install a run's bundle into the web app.")
    parser.add_argument("repo_id")
    parser.add_argument("--runs-dir", type=Path, default=runs.DEFAULT_RUNS_DIR)
    parser.add_argument("--bundles", type=Path, default=WEB_BUNDLES)
    args = parser.parse_args()
    try:
        print(f"installed {install(args.repo_id, args.runs_dir, args.bundles)}")
    except CodeXrayError as error:
        raise SystemExit(f"codexray: {error}") from error


if __name__ == "__main__":
    main()
