"""The nodes and edges of the map (spec.md §7.1).

One snapshot at a time, the files of the snapshot become a tree:

    repo -> area -> module -> folder -> file -> class, function

and the file-to-file links of Stage 2 become edges, stored once, at file level. A link
between two folders, modules or areas is the sum of the links between their files
(`rollup.py`).

IDs stay the same across snapshot dates:

    R:<repo id>    A:<area name>    M:<module name>    D:<folder path>
    F:<canonical path>              the file's path at END, from `path_map`
    <file id>#<name>                a class
    <file id>#<name>()              a function

A second class or function with the same name in one file gets `~2`, `~3`, ... in line
order. Only files that were read with a grammar and are production, test or generated
code are on the map; every other file stays in `snapshot_files`.
"""

from __future__ import annotations

import csv
import tempfile
from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import duckdb

from codexray.model import modules

KINDS = ("production", "test", "generated")  # node kinds, in order of precedence
DELETED = "<deleted>"
SAME_FOLDER = "same-folder"

NODE_COLUMNS = (
    ("repo", "VARCHAR"),
    ("snapshot_sha", "VARCHAR"),
    ("id", "VARCHAR"),
    ("parent_id", "VARCHAR"),
    ("level", "VARCHAR"),
    ("path", "VARCHAR"),
    ("kind", "VARCHAR"),
    ("start_line", "INTEGER"),
    ("end_line", "INTEGER"),
    ("loc", "INTEGER"),
)
FILES_TABLE = "model_files"
FILE_COLUMNS = (
    ("snapshot_sha", "VARCHAR"),
    ("path", "VARCHAR"),
    ("id", "VARCHAR"),
    ("module_id", "VARCHAR"),
    ("kind", "VARCHAR"),
    ("blob_sha", "VARCHAR"),
)


@dataclass
class SnapshotTree:
    """The tree of one snapshot, down to its files."""

    sha: str
    rule: str
    nodes: list[tuple] = field(default_factory=list)  # rows for `nodes`
    files: list[tuple] = field(default_factory=list)  # rows for the working table
    areas: list[str] = field(default_factory=list)
    modules: list[str] = field(default_factory=list)
    files_by_kind: dict[str, int] = field(default_factory=dict)
    id_collisions: int = 0


def repo_node_id(repo_id: str) -> str:
    return f"R:{repo_id}"


def build_snapshot(
    repo: str,
    repo_id: str,
    sha: str,
    rows: Sequence[tuple],
    canonical: Mapping[str, str],
    cfg: Mapping[str, Any],
    override: modules.Override | None,
) -> SnapshotTree:
    """Build the tree of one snapshot.

    `rows` are that snapshot's `snapshot_files` rows as (path, language, path_class, lines,
    blob_sha). `canonical` is `path_map`: historical path -> path at END or `<deleted>`.
    """
    on_map = sorted((r for r in rows if r[1] and r[2] in KINDS), key=lambda r: r[0])
    found = modules.detect(
        (r[0] for r in on_map if r[2] == KINDS[0]), (r[0] for r in rows), cfg, override
    )
    tree = SnapshotTree(sha=sha, rule=found.rule)
    root = repo_node_id(repo_id)

    def canonical_path(path: str) -> str:
        mapped = canonical.get(path, path)
        return path if mapped == DELETED else mapped

    # A file whose path already is its canonical path keeps that id if two files map to it.
    file_ids: dict[str, str] = {}
    taken: set[str] = set()
    for path in sorted((r[0] for r in on_map), key=lambda p: (canonical_path(p) != p, p)):
        file_id = f"F:{canonical_path(path)}"
        if file_id in taken:
            file_id = f"{file_id}~{path}"
            tree.id_collisions += 1
        taken.add(file_id)
        file_ids[path] = file_id

    module_of_file = {r[0]: found.module_of(modules.folder_of(r[0])) for r in on_map}
    groups = {(g.level, g.name): g for g in found.groups()}

    def group_id(level: str, name: str) -> str:
        return ("A:" if level == modules.AREA else "M:") + name

    parents: dict[str, str | None] = {root: None}
    levels: dict[str, str] = {root: "repo"}
    paths: dict[str, str] = {root: ""}
    for (level, name), group in groups.items():
        node_id = group_id(level, name)
        parents[node_id] = group_id(modules.AREA, group.parent) if group.parent else root
        levels[node_id] = level
        paths[node_id] = group.path

    loc: dict[str, int] = defaultdict(int)
    kinds: dict[str, set[str]] = defaultdict(set)
    counts: dict[str, int] = defaultdict(int)
    file_nodes: list[tuple] = []
    for path, _language, kind, lines, blob_sha in on_map:
        module = groups[(modules.MODULE, module_of_file[path])]
        module_id = group_id(modules.MODULE, module.name)
        parent = module_id
        folder = modules.folder_of(path)
        if found.is_whole_folder(module.name) and folder != module.path:
            # Folder nodes from the module's own folder down to the file's folder.
            below = folder[len(module.path) + 1 :] if module.path else folder
            current = module.path
            for segment in below.split("/"):
                current = f"{current}/{segment}" if current else segment
                folder_id = f"D:{current}"
                if folder_id not in parents:
                    parents[folder_id] = parent
                    levels[folder_id] = "folder"
                    paths[folder_id] = current
                parent = folder_id
        size = int(lines or 0)
        file_id = file_ids[path]
        file_nodes.append((repo, sha, file_id, parent, "file", path, kind, None, None, size))
        tree.files.append((sha, path, file_id, module_id, kind, blob_sha))
        counts[kind] += 1
        above: str | None = parent
        while above is not None:
            loc[above] += size
            kinds[above].add(kind)
            above = parents[above]

    for node_id in sorted(parents):
        kind = next((k for k in KINDS if k in kinds[node_id]), KINDS[0])
        tree.nodes.append(
            (repo, sha, node_id, parents[node_id], levels[node_id], paths[node_id], kind)
            + (None, None, loc[node_id])
        )
    tree.nodes += sorted(file_nodes, key=lambda row: row[2])
    tree.areas = sorted(name for level, name in groups if level == modules.AREA)
    tree.modules = sorted(name for level, name in groups if level == modules.MODULE)
    tree.files_by_kind = {kind: counts[kind] for kind in KINDS}
    return tree


def create_files_table(con: duckdb.DuckDBPyConnection) -> None:
    """The working table that ties each path of each snapshot to its node and module."""
    columns = ", ".join(f"{name} {kind}" for name, kind in FILE_COLUMNS)
    con.execute(f"CREATE OR REPLACE TEMP TABLE {FILES_TABLE} ({columns})")


def load_rows(
    con: duckdb.DuckDBPyConnection,
    table: str,
    columns: Sequence[tuple[str, str]],
    rows: Sequence[tuple],
) -> None:
    """Bulk-insert rows through a temporary file: text quoted, numbers bare, None empty."""
    if not rows:
        return
    names = ", ".join(name for name, _ in columns)
    spec = ", ".join(f"'{name}': '{kind}'" for name, kind in columns)
    with tempfile.TemporaryDirectory(prefix="codexray-model-") as scratch:
        path = Path(scratch) / f"{table}.csv"
        with path.open("w", encoding="utf-8", newline="") as out:
            csv.writer(out, quoting=csv.QUOTE_STRINGS, lineterminator="\n").writerows(rows)
        con.execute(
            f'INSERT INTO "{table}" ({names}) SELECT * FROM read_csv($1, header = false, '
            f"delim = ',', quote = '\"', escape = '\"', new_line = '\\n', auto_detect = false, "
            f"strict_mode = true, allow_quoted_nulls = false, nullstr = '', "
            f"columns = {{{spec}}})",
            [str(path)],
        )


def write_classes_and_functions(
    con: duckdb.DuckDBPyConnection, repo: str, function_kind: str
) -> None:
    """Class and function nodes for every file on the map, from the Stage 2 tables.

    `function_kind` is the definition kind Stage 2 gives a top-level function; those are
    function nodes, not classes.
    """
    con.execute(
        f"""
        INSERT INTO nodes (repo, snapshot_sha, id, parent_id, level, path, kind,
                           start_line, end_line, loc)
        SELECT $repo, f.snapshot_sha,
               f.id || '#' || d.name || CASE WHEN d.nth > 1 THEN '~' || d.nth ELSE '' END,
               f.id, 'class', f.path, f.kind, d.start_line, d.end_line,
               d.end_line - d.start_line + 1
        FROM {FILES_TABLE} f
        JOIN (
            SELECT blob_sha, name, start_line, end_line,
                   row_number() OVER (PARTITION BY blob_sha, name
                                      ORDER BY start_line, end_line) AS nth
            FROM (SELECT DISTINCT blob_sha, name, start_line, end_line
                  FROM definitions WHERE kind <> $function_kind)
        ) d ON d.blob_sha = f.blob_sha
        ORDER BY 2, 3
        """,
        {"repo": repo, "function_kind": function_kind},
    )
    con.execute(
        f"""
        INSERT INTO nodes (repo, snapshot_sha, id, parent_id, level, path, kind,
                           start_line, end_line, loc)
        SELECT $repo, f.snapshot_sha,
               f.id || '#' || d.name || '()' || CASE WHEN d.nth > 1 THEN '~' || d.nth ELSE '' END,
               f.id, 'function', f.path, f.kind, d.start_line, d.end_line, d.length
        FROM {FILES_TABLE} f
        JOIN (
            SELECT blob_sha, name, start_line, end_line, length,
                   row_number() OVER (PARTITION BY blob_sha, name
                                      ORDER BY start_line, end_line) AS nth
            FROM (SELECT DISTINCT blob_sha, name, start_line, end_line, length FROM functions)
        ) d ON d.blob_sha = f.blob_sha
        ORDER BY 2, 3
        """,
        {"repo": repo},
    )


def write_edges(con: duckdb.DuckDBPyConnection, repo: str, max_refs: int) -> None:
    """One edge per pair of files and linking rule, with its evidence lines.

    `count` is the number of link lines; `refs` keeps the first `max_refs` of them as
    evidence records (spec.md §4.4), in line order.
    """
    con.execute(
        f"""
        INSERT INTO edges (repo, snapshot_sha, id, src, dst, kind, how, count, refs)
        SELECT $repo, l.snapshot_sha, s.id || '->' || d.id || '|' || l.rule, s.id, d.id,
               'uses', l.rule, count(*),
               to_json(list_transform(
                   list_slice(list(l.line ORDER BY l.line, l.name), 1, $max_refs),
                   lambda line_no, i: {{
                       'blob_sha': s.blob_sha, 'commits': []::VARCHAR[], 'end_line': line_no,
                       'id': 'E' || i, 'kind': 'lines', 'path': s.path, 'repo': $repo,
                       'role': CASE WHEN l.rule = $same_folder THEN 'name used' ELSE 'import' END,
                       'snapshot_sha': l.snapshot_sha, 'start_line': line_no}}))
        FROM links l
        JOIN {FILES_TABLE} s ON s.snapshot_sha = l.snapshot_sha AND s.path = l.src_path
        JOIN {FILES_TABLE} d ON d.snapshot_sha = l.snapshot_sha AND d.path = l.dst_path
        WHERE l.repo = $repo
        GROUP BY l.snapshot_sha, s.id, d.id, l.rule, s.path, s.blob_sha
        ORDER BY 2, 3
        """,
        {"repo": repo, "max_refs": max_refs, "same_folder": SAME_FOLDER},
    )


def links_off_the_map(con: duckdb.DuckDBPyConnection, repo: str) -> dict[str, int]:
    """Per snapshot, the Stage 2 links with an end that is not a node of the map."""
    rows = con.execute(
        f"""
        SELECT l.snapshot_sha, count(*)
        FROM links l
        LEFT JOIN {FILES_TABLE} s ON s.snapshot_sha = l.snapshot_sha AND s.path = l.src_path
        LEFT JOIN {FILES_TABLE} d ON d.snapshot_sha = l.snapshot_sha AND d.path = l.dst_path
        WHERE l.repo = ? AND (s.id IS NULL OR d.id IS NULL)
        GROUP BY l.snapshot_sha ORDER BY 1
        """,
        [repo],
    ).fetchall()
    return {sha: int(count) for sha, count in rows}
