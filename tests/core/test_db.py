from __future__ import annotations

from pathlib import Path

from codexray.core import db

# Every table the spec names for Stages 1 to 5, plus bookkeeping. A lane that adds or
# renames a table updates this list in the same change, which makes the change visible.
EXPECTED_TABLES = {
    # Stage 1 (spec.md §5.8)
    "snapshots", "snapshot_files", "commits", "file_changes", "path_map",
    "structural_events", "ai_events", "monthly_metrics", "line_origin", "prs",
    # Stage 2 (§6.2, §6.3, §6.6)
    "blobs_read", "definitions", "imports", "names_used", "functions", "read_problems",
    "links", "parse_coverage",
    # Stage 3 (§7.1)
    "nodes", "edges",
    # Stage 5 (§9)
    "decision_checks", "candidate_findings", "yardsticks", "module_order", "hotspots",
}  # fmt: skip


def test_all_tables_exist_after_connect() -> None:
    con = db.connect(":memory:")
    assert set(db.table_names(con)) == EXPECTED_TABLES


def test_schema_can_be_applied_twice(tmp_path: Path) -> None:
    path = tmp_path / "run" / "codexray.duckdb"
    db.connect(path).close()
    con = db.connect(path)
    db.apply_schema(con)
    assert set(db.table_names(con)) == EXPECTED_TABLES


def test_fingerprint_ignores_insert_order_and_sees_changes() -> None:
    rows = [("r", "old/a", "new/a"), ("r", "old/b", "<deleted>"), ("r", "old/c", "new/c")]

    def filled(order: list[tuple[str, str, str]]):
        con = db.connect(":memory:")
        con.executemany("INSERT INTO path_map VALUES (?, ?, ?)", order)
        return con

    forward = db.fingerprint(filled(rows))
    assert forward == db.fingerprint(filled(rows[::-1]))

    changed = filled(rows)
    changed.execute("UPDATE path_map SET canonical_path = 'new/z' WHERE historical_path = 'old/a'")
    after = db.fingerprint(changed)
    assert after["path_map"] != forward["path_map"]
    assert after["commits"] == forward["commits"]


def test_timestamps_read_back_the_same_in_any_zone() -> None:
    con = db.connect(":memory:")
    con.execute(
        "INSERT INTO commits VALUES ('r', 'abc', ['p'], TIMESTAMP '2025-03-01 00:00:00', "
        "TIMESTAMP '2025-02-28 23:59:59', 'k', 1, 2, 3, false, false, NULL, 'no_ai_signal', "
        "NULL, NULL, NULL)"
    )
    before = db.fingerprint(con, ["commits"])
    con.execute("SET TimeZone = 'Asia/Tokyo'")
    assert db.fingerprint(con, ["commits"]) == before
