"""Rolling links up the tree, and the check that nothing is lost on the way (spec.md §7.1).

Links are stored once, between files. A link between two folders, modules or areas is the
number of links between the files inside them, found by lifting both ends to the level
asked for. A file without a node at that level (a file directly in a module has no
folder; a module outside any area has no area) is lifted to the nearest level above.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass

import duckdb

from codexray.core.errors import CodeXrayError
from codexray.model.build import FILES_TABLE

RANK = {"repo": 0, "area": 1, "module": 2, "folder": 3, "file": 4}
LEVELS = ("folder", "module", "area", "repo")  # from the finest to the coarsest

Links = dict[tuple[str, str], int]


@dataclass(frozen=True)
class Tree:
    """The map of one snapshot without classes and functions."""

    parent: dict[str, str | None]
    level: dict[str, str]

    def lift(self, node_id: str, level: str) -> str:
        """The node at `level` that holds `node_id`, or the nearest node above that level."""
        current = node_id
        while RANK[self.level[current]] > RANK[level]:
            above = self.parent[current]
            if above is None:
                raise CodeXrayError(f"node {current} has no parent and is not the repository")
            current = above
        return current


def load_tree(con: duckdb.DuckDBPyConnection, repo: str, sha: str) -> Tree:
    rows = con.execute(
        "SELECT id, parent_id, level FROM nodes WHERE repo = ? AND snapshot_sha = ? "
        "AND level IN ('repo', 'area', 'module', 'folder', 'file') ORDER BY id",
        [repo, sha],
    ).fetchall()
    return Tree({row[0]: row[1] for row in rows}, {row[0]: row[2] for row in rows})


def file_links(con: duckdb.DuckDBPyConnection, repo: str, sha: str) -> Links:
    """Links between files: (source file, target file) -> number of link lines."""
    rows = con.execute(
        "SELECT src, dst, sum(count) FROM edges WHERE repo = ? AND snapshot_sha = ? "
        "GROUP BY src, dst ORDER BY src, dst",
        [repo, sha],
    ).fetchall()
    return {(src, dst): int(count) for src, dst, count in rows}


def roll_up(tree: Tree, links: Links, level: str) -> Links:
    """`links` with both ends lifted to `level`. Links inside one node stay, as (n, n)."""
    lifted: Links = defaultdict(int)
    for (src, dst), count in links.items():
        lifted[(tree.lift(src, level), tree.lift(dst, level))] += count
    return dict(lifted)


def module_links(con: duckdb.DuckDBPyConnection, repo: str, sha: str) -> Links:
    """Links between modules at one snapshot: (source module, target module) -> count."""
    return roll_up(load_tree(con, repo, sha), file_links(con, repo, sha), "module")


def check(con: duckdb.DuckDBPyConnection, repo: str, sha: str) -> dict[str, int]:
    """The built-in check of one snapshot. Raises if the map does not add up.

    - The tree is connected: one repository node, every other node reaches it.
    - Every edge joins two file nodes, and the edges hold every Stage 2 link between
      files that are on the map.
    - Rolled up one level at a time, every level holds the same number of links.
    - The module level, reached by climbing the tree, equals the module level counted
      straight from the Stage 2 links and each file's module.

    Returns the number of links between different nodes at each level. It needs the
    working table of files, so it runs inside the stage.
    """
    tree = load_tree(con, repo, sha)
    roots = [node for node, parent in tree.parent.items() if parent is None]
    if len(roots) != 1 or tree.level[roots[0]] != "repo":
        raise CodeXrayError(f"snapshot {sha}: the map needs exactly one repository node")
    for node in tree.parent:
        steps, current = 0, node
        while tree.parent[current] is not None:
            current = tree.parent[current]  # type: ignore[assignment]
            steps += 1
            if current not in tree.parent or steps > len(tree.parent):
                raise CodeXrayError(f"snapshot {sha}: node {node} does not reach the repository")

    links = file_links(con, repo, sha)
    for src, dst in links:
        if tree.level.get(src) != "file" or tree.level.get(dst) != "file":
            raise CodeXrayError(f"snapshot {sha}: edge {src} -> {dst} does not join two files")
    total = sum(links.values())
    expected = con.execute(
        f"""
        SELECT count(*) FROM links l
        JOIN {FILES_TABLE} s ON s.snapshot_sha = l.snapshot_sha AND s.path = l.src_path
        JOIN {FILES_TABLE} d ON d.snapshot_sha = l.snapshot_sha AND d.path = l.dst_path
        WHERE l.repo = ? AND l.snapshot_sha = ?
        """,
        [repo, sha],
    ).fetchone()[0]
    if total != expected:
        raise CodeXrayError(
            f"snapshot {sha}: the edges hold {total} links, Stage 2 has {expected} between "
            "files on the map"
        )

    crossing = {"file": sum(n for (a, b), n in links.items() if a != b)}
    current = links
    by_level: dict[str, Links] = {}
    for level in LEVELS:
        current = roll_up(tree, current, level)
        by_level[level] = current
        if sum(current.values()) != total:
            raise CodeXrayError(
                f"snapshot {sha}: rolled up to {level} level the map holds "
                f"{sum(current.values())} links, not {total}"
            )
        crossing[level] = sum(n for (a, b), n in current.items() if a != b)

    direct = {
        (src, dst): int(count)
        for src, dst, count in con.execute(
            f"""
            SELECT s.module_id, d.module_id, count(*) FROM links l
            JOIN {FILES_TABLE} s ON s.snapshot_sha = l.snapshot_sha AND s.path = l.src_path
            JOIN {FILES_TABLE} d ON d.snapshot_sha = l.snapshot_sha AND d.path = l.dst_path
            WHERE l.repo = ? AND l.snapshot_sha = ?
            GROUP BY 1, 2
            """,
            [repo, sha],
        ).fetchall()
    }
    if direct != by_level["module"]:
        raise CodeXrayError(
            f"snapshot {sha}: module links rolled up from the files differ from module links "
            "counted from the Stage 2 links"
        )
    return crossing
