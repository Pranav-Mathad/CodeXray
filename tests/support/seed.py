"""A small, hand-made project written straight into a run's database.

Stage tests that need Stage 1 to 3 tables (history, files, links, the map) can use this
instead of running the stages before them. Everything here is synthetic: the repository,
the paths, the people and the dates are made up.

The project has four modules under `synthetic/`, used front to back in the order
`alpha -> bravo -> charlie -> delta`, and two snapshots:

- 2025-03-01 (`sponsor_date`): 11 files. No two-way module pair.
- 2026-04-21 (`end`): 12 files. `synthetic/charlie/CharlieRow.java` was renamed to
  `synthetic/charlie/CharlieRecord.java`, `synthetic/bravo/BravoHelper.java` was added,
  and `synthetic/charlie/CharlieQuery.java` gained one import of
  `synthetic/bravo/BravoRules.java`. That makes `bravo <-> charlie` the only two-way
  module pair: 11 links from bravo to charlie, 1 link back. A cheap-loop check finds
  exactly one candidate, at the end snapshot.

The `repo` column holds the repository's full name, as in records (CONTRIBUTING.md,
"Choices the scaffold made"); the repo id appears only in the repo node id `R:<repo_id>`.

Usage:

    con = db.connect(":memory:")
    ids = seed_small_project(con)
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any

import duckdb

from codexray.core.contracts import Evidence, to_plain

REPO_ID = "synthetic-project"
REPO = "example-org/synthetic-project"
ROOT = "synthetic"
MODULES = ("alpha", "bravo", "charlie", "delta")


def _hex(prefix: str) -> str:
    """A fixed, obviously made-up 40-character id."""
    return prefix.ljust(40, "0")


C1, C2, C3, C4, C5, C6 = (_hex(f"c{n}") for n in range(1, 7))

ALPHA_PAGE = "synthetic/alpha/AlphaPage.java"
ALPHA_FORM = "synthetic/alpha/AlphaForm.java"
ALPHA_TEST = "synthetic/alpha/AlphaPageTest.java"
BRAVO_SERVICE = "synthetic/bravo/BravoService.java"
BRAVO_RULES = "synthetic/bravo/BravoRules.java"
BRAVO_HELPER = "synthetic/bravo/BravoHelper.java"
CHARLIE_STORE = "synthetic/charlie/CharlieStore.java"
CHARLIE_ROW = "synthetic/charlie/CharlieRow.java"
CHARLIE_RECORD = "synthetic/charlie/CharlieRecord.java"
CHARLIE_QUERY = "synthetic/charlie/CharlieQuery.java"
DELTA_TEXT = "synthetic/delta/DeltaText.java"
DELTA_CLOCK = "synthetic/delta/DeltaClock.java"
README = "README.md"


@dataclass(frozen=True)
class _Change:
    path: str
    status: str  # A | M | R
    blob: str
    lines: int
    added: int
    deleted: int
    old_path: str | None = None


@dataclass(frozen=True)
class _Commit:
    sha: str
    parents: tuple[str, ...]
    when: datetime
    author_key: str
    is_bot: bool
    ai_label: str
    changes: tuple[_Change, ...]


def _added(path: str, blob: str, lines: int) -> _Change:
    return _Change(path, "A", _hex(blob), lines, lines, 0)


def _modified(path: str, blob: str, lines: int, added: int, deleted: int) -> _Change:
    return _Change(path, "M", _hex(blob), lines, added, deleted)


DEV_ONE = "dev.one@example.invalid"
DEV_TWO = "dev.two@example.invalid"
BOT = "example-bot[bot]@example.invalid"

HISTORY: tuple[_Commit, ...] = (
    _Commit(
        C1,
        (),
        datetime(2024, 5, 6, 12, 0, 0),
        DEV_ONE,
        False,
        "no_ai_signal",
        (
            _added(README, "b11", 6),
            _added(ALPHA_FORM, "b02", 30),
            _added(ALPHA_PAGE, "b01", 40),
            _added(ALPHA_TEST, "b03", 25),
            _added(BRAVO_RULES, "b05", 45),
            _added(BRAVO_SERVICE, "b04", 60),
            _added(CHARLIE_QUERY, "b08", 35),
            _added(CHARLIE_ROW, "b07", 20),
            _added(CHARLIE_STORE, "b06", 50),
            _added(DELTA_CLOCK, "b10", 18),
            _added(DELTA_TEXT, "b09", 15),
        ),
    ),
    _Commit(
        C2,
        (C1,),
        datetime(2024, 11, 12, 12, 0, 0),
        DEV_TWO,
        False,
        "no_ai_signal",
        (
            _modified(ALPHA_FORM, "b12", 34, 6, 2),
            _modified(ALPHA_TEST, "b13", 28, 4, 1),
        ),
    ),
    _Commit(
        C3,
        (C2,),
        datetime(2025, 2, 3, 12, 0, 0),
        BOT,
        True,
        "bot_automation",
        (_modified(README, "b14", 7, 2, 1),),
    ),
    _Commit(
        C4,
        (C3,),
        datetime(2025, 6, 17, 12, 0, 0),
        DEV_ONE,
        False,
        "no_ai_signal",
        (
            _modified(BRAVO_RULES, "b17", 45, 1, 1),
            _modified(BRAVO_SERVICE, "b16", 60, 1, 1),
            _Change(CHARLIE_RECORD, "R", _hex("b15"), 20, 2, 2, old_path=CHARLIE_ROW),
            _modified(CHARLIE_STORE, "b18", 50, 1, 1),
        ),
    ),
    _Commit(
        C5,
        (C4,),
        datetime(2025, 10, 8, 12, 0, 0),
        DEV_TWO,
        False,
        "no_ai_signal",
        (
            _added(BRAVO_HELPER, "b19", 28),
            _modified(CHARLIE_QUERY, "b20", 38, 3, 0),
        ),
    ),
    _Commit(
        C6,
        (C5,),
        datetime(2026, 4, 20, 12, 0, 0),
        DEV_ONE,
        False,
        "no_ai_signal",
        (_modified(BRAVO_SERVICE, "b21", 62, 4, 2),),
    ),
)

# (date, role, commit): each commit is the last one before 00:00 UTC on the date.
SNAPSHOTS: tuple[tuple[date, str, str], ...] = (
    (date(2025, 3, 1), "sponsor_date", C3),
    (date(2026, 4, 21), "end", C6),
)

# Historical path -> path at END.
RENAMES = {CHARLIE_ROW: CHARLIE_RECORD}

# Links per snapshot: (src_path, dst_path, rule, line, name), paths as of that snapshot.
_COMMON_LINKS: tuple[tuple[str, str, str, int, str], ...] = (
    (ALPHA_PAGE, BRAVO_SERVICE, "import-path", 3, "BravoService"),
    (ALPHA_PAGE, ALPHA_FORM, "same-folder", 8, "AlphaForm"),
    (ALPHA_FORM, BRAVO_RULES, "import-path", 3, "BravoRules"),
    (ALPHA_FORM, DELTA_TEXT, "import-path", 4, "DeltaText"),
    (ALPHA_TEST, ALPHA_PAGE, "same-folder", 5, "AlphaPage"),
    (BRAVO_SERVICE, CHARLIE_STORE, "import-path", 3, "CharlieStore"),
    (BRAVO_SERVICE, CHARLIE_STORE, "import-path", 4, "Page"),
    (BRAVO_SERVICE, CHARLIE_QUERY, "import-path", 6, "CharlieQuery"),
    (BRAVO_SERVICE, DELTA_CLOCK, "import-path", 7, "DeltaClock"),
    (BRAVO_SERVICE, BRAVO_RULES, "same-folder", 9, "BravoRules"),
    (BRAVO_RULES, CHARLIE_STORE, "import-path", 3, "CharlieStore"),
    (BRAVO_RULES, CHARLIE_QUERY, "import-path", 5, "CharlieQuery"),
    (BRAVO_RULES, CHARLIE_QUERY, "import-path", 6, "Filter"),
    (CHARLIE_STORE, DELTA_CLOCK, "import-path", 3, "DeltaClock"),
    (CHARLIE_QUERY, DELTA_TEXT, "import-path", 3, "DeltaText"),
    (DELTA_CLOCK, DELTA_TEXT, "same-folder", 5, "DeltaText"),
)

# The one link from charlie back to bravo, added in C5.
WEAK_LINK = (CHARLIE_QUERY, BRAVO_RULES, "import-path", 4, "BravoRules")

LINKS: dict[str, tuple[tuple[str, str, str, int, str], ...]] = {
    C3: _COMMON_LINKS
    + (
        (BRAVO_SERVICE, CHARLIE_ROW, "import-path", 5, "CharlieRow"),
        (BRAVO_RULES, CHARLIE_ROW, "import-path", 4, "CharlieRow"),
        (CHARLIE_STORE, CHARLIE_ROW, "same-folder", 6, "CharlieRow"),
        (CHARLIE_QUERY, CHARLIE_STORE, "same-folder", 8, "CharlieStore"),
    ),
    C6: _COMMON_LINKS
    + (
        (BRAVO_SERVICE, CHARLIE_RECORD, "import-path", 5, "CharlieRecord"),
        (BRAVO_RULES, CHARLIE_RECORD, "import-path", 4, "CharlieRecord"),
        (CHARLIE_STORE, CHARLIE_RECORD, "same-folder", 6, "CharlieRecord"),
        (CHARLIE_QUERY, CHARLIE_STORE, "same-folder", 11, "CharlieStore"),
        (BRAVO_HELPER, CHARLIE_STORE, "import-path", 3, "CharlieStore"),
        (BRAVO_HELPER, CHARLIE_RECORD, "import-path", 4, "CharlieRecord"),
        (BRAVO_HELPER, CHARLIE_QUERY, "import-path", 5, "CharlieQuery"),
        (BRAVO_HELPER, DELTA_TEXT, "import-path", 6, "DeltaText"),
        WEAK_LINK,
    ),
}

_EVIDENCE_ROLE = {"import-path": "import", "relative": "import", "same-folder": "name used"}


def canonical(path: str) -> str:
    return RENAMES.get(path, path)


def file_id(path: str) -> str:
    return f"F:{canonical(path)}"


def module_of(path: str) -> str:
    return path.split("/")[1]


def module_id(name: str) -> str:
    return f"M:{name}"


def _path_class(path: str) -> tuple[str, str]:
    if path == README:
        return "docs", "documentation file name"
    if path.endswith("Test.java"):
        return "test", "test file name"
    return "production", "default"


def _language(path: str) -> str | None:
    return "java" if path.endswith(".java") else None


def _files_at(sha: str) -> dict[str, tuple[str, int]]:
    """path -> (blob_sha, lines) after replaying history up to and including `sha`."""
    files: dict[str, tuple[str, int]] = {}
    for commit in HISTORY:
        for change in commit.changes:
            if change.old_path is not None:
                del files[change.old_path]
            files[change.path] = (change.blob, change.lines)
        if commit.sha == sha:
            return files
    raise ValueError(f"unknown commit {sha}")


def _insert(con: duckdb.DuckDBPyConnection, table: str, rows: list[dict[str, Any]]) -> None:
    rows = sorted(rows, key=lambda row: json.dumps(row, default=str, sort_keys=True))
    columns = list(rows[0])
    names = ", ".join(columns)
    marks = ", ".join("?" for _ in columns)
    sql = f'INSERT INTO "{table}" ({names}) VALUES ({marks})'
    con.executemany(sql, [[row[c] for c in columns] for row in rows])


def _history_rows() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    commits, changes = [], []
    for c in HISTORY:
        commits.append(
            {
                "repo": REPO,
                "sha": c.sha,
                "parents": list(c.parents),
                "committer_date": c.when,
                "author_date": c.when,
                "author_key": c.author_key,
                "files_changed": len(c.changes),
                "lines_added": sum(ch.added for ch in c.changes),
                "lines_deleted": sum(ch.deleted for ch in c.changes),
                "is_bot": c.is_bot,
                "is_noise": False,
                "restructuring_label": None,
                "ai_label": c.ai_label,
                "ai_strength": None,
                "ai_evidence": None,
                "pr_number": None,
            }
        )
        for ch in c.changes:
            changes.append(
                {
                    "repo": REPO,
                    "sha": c.sha,
                    "path": ch.path,
                    "status": ch.status,
                    "old_path": ch.old_path,
                    "canonical_path": canonical(ch.path),
                    "added": ch.added,
                    "deleted": ch.deleted,
                }
            )
    return commits, changes


def _path_map_rows() -> list[dict[str, Any]]:
    seen = {ch.path for c in HISTORY for ch in c.changes}
    return [
        {"repo": REPO, "historical_path": path, "canonical_path": canonical(path)}
        for path in sorted(seen)
    ]


def _snapshot_rows() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    snapshots, files = [], []
    for when, role, sha in SNAPSHOTS:
        state = _files_at(sha)
        snapshots.append(
            {
                "repo": REPO,
                "snapshot_date": when,
                "snapshot_sha": sha,
                "role": role,
                "file_count": len(state),
                "line_count": sum(lines for _, lines in state.values()),
            }
        )
        for path, (blob, lines) in state.items():
            path_class, reason = _path_class(path)
            files.append(
                {
                    "repo": REPO,
                    "snapshot_sha": sha,
                    "path": path,
                    "blob_sha": blob,
                    "lines": lines,
                    "language": _language(path),
                    "path_class": path_class,
                    "reason": reason,
                }
            )
    return snapshots, files


def _map_rows(
    sha: str,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    """links, nodes and edges for one snapshot."""
    state = _files_at(sha)
    links = [
        {
            "repo": REPO,
            "snapshot_sha": sha,
            "src_path": src,
            "dst_path": dst,
            "rule": rule,
            "line": line,
            "name": name,
        }
        for src, dst, rule, line, name in LINKS[sha]
    ]

    nodes: list[dict[str, Any]] = []
    module_loc = dict.fromkeys(MODULES, 0)
    for path, (_, lines) in state.items():
        path_class, _ = _path_class(path)
        if path_class not in ("production", "test"):
            continue
        module_loc[module_of(path)] += lines
        nodes.append(
            {
                "repo": REPO,
                "snapshot_sha": sha,
                "id": file_id(path),
                "parent_id": module_id(module_of(path)),
                "level": "file",
                "path": path,
                "kind": path_class,
                "start_line": None,
                "end_line": None,
                "loc": lines,
            }
        )
    for name in MODULES:
        nodes.append(
            {
                "repo": REPO,
                "snapshot_sha": sha,
                "id": module_id(name),
                "parent_id": f"R:{REPO_ID}",
                "level": "module",
                "path": f"{ROOT}/{name}",
                "kind": "production",
                "start_line": None,
                "end_line": None,
                "loc": module_loc[name],
            }
        )
    nodes.append(
        {
            "repo": REPO,
            "snapshot_sha": sha,
            "id": f"R:{REPO_ID}",
            "parent_id": None,
            "level": "repo",
            "path": "",
            "kind": "production",
            "start_line": None,
            "end_line": None,
            "loc": sum(module_loc.values()),
        }
    )

    # One edge per file pair, stored at the finest level; module counts are sums of these.
    pairs: dict[tuple[str, str], list[tuple[str, str, str, int, str]]] = {}
    for link in LINKS[sha]:
        pairs.setdefault((file_id(link[0]), file_id(link[1])), []).append(link)
    edges = []
    for (src, dst), group in sorted(pairs.items()):
        group = sorted(group, key=lambda link: (link[0], link[3], link[4]))
        rules = sorted({link[2] for link in group})
        if len(rules) != 1:
            raise ValueError(f"seed edge {src} -> {dst} mixes rules {rules}")
        refs = [
            to_plain(
                Evidence(
                    id=f"E{n}",
                    repo=REPO,
                    snapshot_sha=sha,
                    kind="lines",
                    role=_EVIDENCE_ROLE[rule],
                    path=src_path,
                    start_line=line,
                    end_line=line,
                    blob_sha=state[src_path][0],
                )
            )
            for n, (src_path, _, rule, line, _) in enumerate(group, start=1)
        ]
        edges.append(
            {
                "repo": REPO,
                "snapshot_sha": sha,
                "id": f"{src}->{dst}",
                "src": src,
                "dst": dst,
                "kind": "uses",
                "how": rules[0],
                "count": len(group),
                "refs": json.dumps(refs, sort_keys=True, separators=(",", ":")),
            }
        )
    return links, nodes, edges


def seed_small_project(con: duckdb.DuckDBPyConnection) -> dict[str, Any]:
    """Fill the Stage 1 to 3 tables with the synthetic project and return the ids used.

    `con` must come from `codexray.core.db.connect`, which creates the tables.
    """
    snapshots, snapshot_files = _snapshot_rows()
    commits, file_changes = _history_rows()
    links: list[dict[str, Any]] = []
    nodes: list[dict[str, Any]] = []
    edges: list[dict[str, Any]] = []
    for _, _, sha in SNAPSHOTS:
        snapshot_links, snapshot_nodes, snapshot_edges = _map_rows(sha)
        links += snapshot_links
        nodes += snapshot_nodes
        edges += snapshot_edges

    _insert(con, "snapshots", snapshots)
    _insert(con, "snapshot_files", snapshot_files)
    _insert(con, "commits", commits)
    _insert(con, "file_changes", file_changes)
    _insert(con, "path_map", _path_map_rows())
    _insert(con, "links", links)
    _insert(con, "nodes", nodes)
    _insert(con, "edges", edges)

    weak_src, weak_dst, _, weak_line, weak_name = WEAK_LINK
    end_sha = SNAPSHOTS[-1][2]
    return {
        "repo_id": REPO_ID,
        "repo": REPO,
        "repo_node_id": f"R:{REPO_ID}",
        "snapshots": [
            {"date": when.isoformat(), "role": role, "sha": sha} for when, role, sha in SNAPSHOTS
        ],
        "before_sha": SNAPSHOTS[0][2],
        "end_sha": end_sha,
        "commits": [c.sha for c in HISTORY],
        "module_ids": [module_id(name) for name in MODULES],
        "file_ids": sorted({file_id(path) for path in _files_at(end_sha) if path != README}),
        "weak_link": {
            "snapshot_sha": end_sha,
            "src_module": module_id(module_of(weak_src)),
            "dst_module": module_id(module_of(weak_dst)),
            "src_path": weak_src,
            "dst_path": weak_dst,
            "src_file_id": file_id(weak_src),
            "dst_file_id": file_id(weak_dst),
            "line": weak_line,
            "name": weak_name,
        },
    }
