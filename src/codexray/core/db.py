"""The run's DuckDB file: opening it, creating its tables and fingerprinting them.

Tables are declared in `core/schema/*.sql`, one file per stage, so each lane edits its
own file. DuckDB allows one writing process at a time; the pipeline runs its stages one
after another, which satisfies that.

All timestamps are stored as plain TIMESTAMP in UTC. Time-zone-aware columns print
differently depending on the machine's zone, which would break byte-identical output.
"""

from __future__ import annotations

import hashlib
import json
from importlib import resources
from pathlib import Path

import duckdb


def schema_files() -> list[tuple[str, str]]:
    """(file name, SQL text) for every schema file, in file-name order."""
    folder = resources.files("codexray.core") / "schema"
    files = sorted((f for f in folder.iterdir() if f.name.endswith(".sql")), key=lambda f: f.name)
    return [(f.name, f.read_text(encoding="utf-8")) for f in files]


def apply_schema(con: duckdb.DuckDBPyConnection) -> None:
    """Create every table that does not exist yet. Safe to call on every open."""
    for _, sql in schema_files():
        con.execute(sql)


def connect(path: Path | str, *, read_only: bool = False) -> duckdb.DuckDBPyConnection:
    """Open a run's database with all tables present. Use ":memory:" in tests."""
    if str(path) != ":memory:":
        Path(path).parent.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect(str(path), read_only=read_only)
    con.execute("SET TimeZone = 'UTC'")
    if not read_only:
        apply_schema(con)
    return con


def table_names(con: duckdb.DuckDBPyConnection) -> list[str]:
    rows = con.execute(
        "SELECT table_name FROM information_schema.tables "
        "WHERE table_schema = 'main' ORDER BY table_name"
    ).fetchall()
    return [row[0] for row in rows]


def fingerprint(con: duckdb.DuckDBPyConnection, tables: list[str] | None = None) -> dict[str, str]:
    """SHA-256 of each table's rows in sorted order.

    Two runs on the same input must return the same dictionary (spec.md §5.9, §11.3).
    """
    result: dict[str, str] = {}
    for table in tables if tables is not None else table_names(con):
        digest = hashlib.sha256()
        cursor = con.execute(f'SELECT * FROM "{table}" ORDER BY ALL')
        while batch := cursor.fetchmany(10_000):
            for row in batch:
                digest.update(json.dumps(row, default=str, ensure_ascii=False).encode("utf-8"))
                digest.update(b"\n")
        result[table] = digest.hexdigest()
    return result
