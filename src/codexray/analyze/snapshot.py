"""One snapshot of the map, read from the Stage 1 to 3 tables into plain values.

Every reader takes the repository's full name and a snapshot commit; nothing here assumes
the snapshot is the newest one.

- A file's module is the nearest `module` node above it (spec.md §7.2). A module's areas
  are the `area` nodes above it, nearest first; a module directly under the repository
  has none.
- A file's role is the folder directly under its module's folder (spec.md §7.3), or ""
  for a file directly in the module folder.
- Links are the file-to-file edges of the configured kinds. Edges are stored once, at
  file level; a module-to-module count is the sum over its files. With `link_weight:
  pairs` every file pair counts once instead of by its number of link lines.
"""

from __future__ import annotations

import json
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date
from typing import Any

import duckdb


@dataclass(frozen=True)
class FileInfo:
    id: str  # F:<canonical path>
    path: str  # path at this snapshot
    module: str | None  # module node id
    role: str
    kind: str  # production | test | generated
    loc: int
    blob_sha: str | None
    lines: int | None  # lines in the file, from snapshot_files


@dataclass(frozen=True)
class Link:
    src: str  # file id
    dst: str
    count: int  # link lines between the two files
    refs: tuple[dict, ...]  # evidence records, as stored on the edge


@dataclass(frozen=True)
class ClassInfo:
    id: str
    file_id: str
    name: str
    start_line: int
    end_line: int


@dataclass(frozen=True)
class FunctionInfo:
    name: str
    start_line: int
    end_line: int
    length: int
    branch_count: int


@dataclass
class SnapshotMap:
    repo: str
    sha: str
    snapshot_date: date
    role: str
    files: dict[str, FileInfo]
    modules: dict[str, str]  # module id -> module folder path
    links: list[Link]
    classes: list[ClassInfo] = field(default_factory=list)
    weight_mode: str = "count"
    blobs: dict[str, tuple[str, int | None]] = field(default_factory=dict)  # path -> blob, lines
    names: dict[tuple[str, str], list[str]] = field(default_factory=dict)  # file pair -> names
    functions: dict[str, list[FunctionInfo]] = field(default_factory=dict)  # by blob_sha
    areas: dict[str, tuple[str, ...]] = field(default_factory=dict)  # module -> areas above

    def weight(self, link: Link) -> int:
        return 1 if self.weight_mode == "pairs" else link.count

    def production_links(self) -> list[Link]:
        """Links whose two ends are distinct production files."""
        files = self.files
        return [
            link
            for link in self.links
            if link.src != link.dst
            and files[link.src].kind == "production"
            and files[link.dst].kind == "production"
        ]

    def module_weights(self) -> dict[tuple[str, str], int]:
        """(source module, target module) -> weight of production links between them."""
        weights: dict[tuple[str, str], int] = defaultdict(int)
        for link in self.production_links():
            a, b = self.files[link.src].module, self.files[link.dst].module
            if a and b and a != b:
                weights[(a, b)] += self.weight(link)
        return dict(weights)

    def production_loc(self) -> int:
        return sum(f.loc for f in self.files.values() if f.kind == "production")


def snapshot_list(con: duckdb.DuckDBPyConnection, repo: str) -> list[tuple[date, str, str]]:
    """(date, commit, role) of every snapshot, oldest first."""
    return [
        (row[0], row[1], row[2])
        for row in con.execute(
            "SELECT snapshot_date, snapshot_sha, role FROM snapshots WHERE repo = ? "
            "ORDER BY snapshot_date, snapshot_sha",
            [repo],
        ).fetchall()
    ]


def load_files(
    con: duckdb.DuckDBPyConnection, repo: str, sha: str
) -> tuple[dict[str, FileInfo], dict[str, str]]:
    """File nodes and module folders at one snapshot."""
    nodes = con.execute(
        "SELECT id, parent_id, level, path, kind, loc FROM nodes "
        "WHERE repo = ? AND snapshot_sha = ? ORDER BY id",
        [repo, sha],
    ).fetchall()
    parent = {row[0]: row[1] for row in nodes}
    level = {row[0]: row[2] for row in nodes}
    modules = {row[0]: row[3] for row in nodes if row[2] == "module"}
    blobs = {
        row[0]: (row[1], row[2])
        for row in con.execute(
            "SELECT path, blob_sha, lines FROM snapshot_files WHERE repo = ? AND snapshot_sha = ?",
            [repo, sha],
        ).fetchall()
    }

    def module_of(node_id: str) -> str | None:
        current = parent.get(node_id)
        seen = set()
        while current is not None and current not in seen:
            if level.get(current) == "module":
                return current
            seen.add(current)
            current = parent.get(current)
        return None

    files = {}
    for node_id, _, node_level, path, kind, loc in nodes:
        if node_level != "file":
            continue
        module = module_of(node_id)
        blob, lines = blobs.get(path, (None, None))
        files[node_id] = FileInfo(
            id=node_id,
            path=path,
            module=module,
            role=_role(path, modules.get(module) if module else None),
            kind=kind,
            loc=int(loc or 0),
            blob_sha=blob,
            lines=lines,
        )
    return files, modules


def load_snapshot(
    con: duckdb.DuckDBPyConnection,
    repo: str,
    sha: str,
    snapshot_date: date,
    role: str,
    settings: dict[str, Any],
) -> SnapshotMap:
    """The map at one snapshot. `settings` is `settings["analyze"]`."""
    files, modules = load_files(con, repo, sha)
    counts: dict[tuple[str, str], int] = defaultdict(int)
    refs: dict[tuple[str, str], list[dict]] = defaultdict(list)
    rows = con.execute(
        "SELECT src, dst, count, refs FROM edges WHERE repo = ? AND snapshot_sha = ? "
        "AND kind IN (SELECT unnest(?::VARCHAR[])) ORDER BY src, dst, id",
        [repo, sha, list(settings["link_kinds"])],
    ).fetchall()
    for src, dst, count, raw in rows:
        if src in files and dst in files:
            counts[(src, dst)] += int(count)
            refs[(src, dst)] += json.loads(raw) if isinstance(raw, str) else list(raw or [])
    links = [
        Link(src, dst, counts[(src, dst)], tuple(_sorted_refs(refs[(src, dst)])))
        for src, dst in sorted(counts)
    ]

    classes = []
    for node_id, parent_id, start, end in con.execute(
        "SELECT id, parent_id, start_line, end_line FROM nodes WHERE repo = ? AND snapshot_sha = ? "
        "AND level = 'class' AND start_line IS NOT NULL AND end_line IS NOT NULL ORDER BY id",
        [repo, sha],
    ).fetchall():
        if parent_id in files:
            name = node_id.rsplit("#", 1)[-1]
            classes.append(ClassInfo(node_id, parent_id, name, int(start), int(end)))

    blobs = {
        row[0]: (row[1], row[2])
        for row in con.execute(
            "SELECT path, blob_sha, lines FROM snapshot_files WHERE repo = ? AND snapshot_sha = ?",
            [repo, sha],
        ).fetchall()
    }
    by_path = {f.path: f.id for f in files.values()}
    names: dict[tuple[str, str], list[str]] = defaultdict(list)
    for src_path, dst_path, name in con.execute(
        "SELECT src_path, dst_path, name FROM links WHERE repo = ? AND snapshot_sha = ? "
        "AND name IS NOT NULL ORDER BY src_path, dst_path, line, name",
        [repo, sha],
    ).fetchall():
        if src_path in by_path and dst_path in by_path:
            names[(by_path[src_path], by_path[dst_path])].append(name)

    functions: dict[str, list[FunctionInfo]] = defaultdict(list)
    production_blobs = sorted(
        {f.blob_sha for f in files.values() if f.kind == "production" and f.blob_sha}
    )
    if production_blobs:
        for blob, name, start, end, length, branches in con.execute(
            "SELECT blob_sha, name, start_line, end_line, length, branch_count FROM functions "
            "WHERE blob_sha IN (SELECT unnest(?::VARCHAR[])) "
            "ORDER BY blob_sha, start_line, name",
            [production_blobs],
        ).fetchall():
            functions[blob].append(FunctionInfo(name, start, end, length, branches))

    above = {
        node_id: (parent_id, level)
        for node_id, parent_id, level in con.execute(
            "SELECT id, parent_id, level FROM nodes WHERE repo = ? AND snapshot_sha = ? "
            "AND level IN ('repo', 'area', 'module') ORDER BY id",
            [repo, sha],
        ).fetchall()
    }
    areas = {}
    for node_id, (parent_id, level) in above.items():
        if level != "module":
            continue
        chain: list[str] = []
        while parent_id in above and above[parent_id][1] == "area" and parent_id not in chain:
            chain.append(parent_id)
            parent_id = above[parent_id][0]
        areas[node_id] = tuple(chain)

    return SnapshotMap(
        repo=repo,
        sha=sha,
        snapshot_date=snapshot_date,
        role=role,
        files=files,
        modules=modules,
        links=links,
        classes=classes,
        weight_mode=settings["link_weight"],
        blobs=blobs,
        names=dict(names),
        functions=dict(functions),
        areas=areas,
    )


def _role(path: str, module_path: str | None) -> str:
    if not module_path:
        return ""
    prefix = module_path.rstrip("/") + "/"
    if not path.startswith(prefix):
        return ""
    rest = path[len(prefix) :].split("/")
    return rest[0] if len(rest) > 1 else ""


def _sorted_refs(refs: list[dict]) -> list[dict]:
    return sorted(refs, key=lambda r: (r.get("path") or "", r.get("start_line") or 0, r.get("id")))
