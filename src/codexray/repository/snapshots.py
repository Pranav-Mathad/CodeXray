"""Snapshots: the files of the mainline at fixed dates (spec.md §5.5, §5.3, §5.8).

Writes two tables for one repo: `snapshots` (one row per date) and `snapshot_files` (one row
per file at each snapshot commit). Nothing is checked out: files are listed with
`git ls-tree` and their contents are read with `git cat-file --batch`.

Dates and their commits
- The dates come from `settings/repository.yaml` (`snapshots`): the first day of each
  quarter from `first_quarter` to `last_quarter`, the `extra_dates`, and END.
- A dated snapshot resolves to the first commit on END's first-parent chain, walking back
  from END, whose committer date is before 00:00 UTC on that date. A date with no such
  commit is skipped.
- The END row carries END itself, dated by END's committer date in UTC. A dated snapshot
  on that day or later is skipped: the run's history stops at END, and the END row already
  holds that day. Two dates may resolve to the same commit; both rows are kept, and the
  files of that commit are listed once.
- Everything skipped or merged is reported in `SnapshotSummary.limits`.

Files and lines
- Only regular files are rows. Submodule links and symbolic links are counted, not listed.
- Every unique blob is read once across all snapshots. `lines` is the number of lines in
  the blob (a last line without a newline counts). It is empty for a binary blob (a NUL
  byte in its first `binary_probe_bytes`) and for a blob larger than `max_blob_bytes`,
  which is not read at all.
- `language` comes from `settings/grammars.yaml` by file extension; empty when not listed.
- `path_class` and `reason` come from `labels.classify_path`. The repository's own
  generated markers (`cleaning.generated_markers`) come first: a marker that is a git
  attribute name is read with `git check-attr` at that snapshot's commit; any other marker
  is looked for in the first `header_marker_lines` lines of the file.
"""

from __future__ import annotations

import os
import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import duckdb

from codexray.core.errors import CodeXrayError
from codexray.repository import git, history, labels

TABLES = ("snapshots", "snapshot_files")
ROLE_QUARTER = "quarter"
ROLE_SPONSOR = "sponsor_date"
ROLE_END = "end"
_SYMLINK_MODE = "120000"

_COLUMNS: dict[str, list[tuple[str, str]]] = {
    "snapshots": [
        ("repo", "VARCHAR"),
        ("snapshot_date", "DATE"),
        ("snapshot_sha", "VARCHAR"),
        ("role", "VARCHAR"),
        ("file_count", "INTEGER"),
        ("line_count", "BIGINT"),
    ],
    "snapshot_files": [
        ("repo", "VARCHAR"),
        ("snapshot_sha", "VARCHAR"),
        ("path", "VARCHAR"),
        ("blob_sha", "VARCHAR"),
        ("lines", "INTEGER"),
        ("language", "VARCHAR"),
        ("path_class", "VARCHAR"),
        ("reason", "VARCHAR"),
    ],
}


@dataclass(frozen=True)
class Snapshot:
    snapshot_date: date
    role: str
    sha: str
    file_count: int = 0
    line_count: int = 0

    def as_dict(self) -> dict[str, Any]:
        return {
            "date": self.snapshot_date.isoformat(),
            "role": self.role,
            "sha": self.sha,
            "file_count": self.file_count,
            "line_count": self.line_count,
        }


@dataclass(frozen=True)
class BlobFacts:
    lines: int | None  # None: binary or not read
    binary: bool
    too_large: bool
    header_marker: str | None  # the header marker found in the first lines


@dataclass
class SnapshotSummary:
    """What `write()` did, for the manifest. No clock time and no local paths."""

    snapshots: list[Snapshot]
    skipped: list[tuple[str, str]]  # (date, why)
    merged: list[tuple[str, str]]  # (date, why)
    rows: dict[str, int]
    unique_commits: int
    unique_blobs: int
    binary_blobs: int
    large_blobs: int
    submodule_entries: int  # summed over the unique snapshot commits
    symlink_entries: int
    generated_by_marker: int  # rows whose class came from a repository marker
    max_blob_bytes: int
    limits: list[str] = field(default_factory=list)

    def coverage(self) -> dict[str, Any]:
        return {
            "snapshots": [s.as_dict() for s in self.snapshots],
            "skipped_dates": [{"date": d, "why": why} for d, why in self.skipped],
            "merged_dates": [{"date": d, "why": why} for d, why in self.merged],
            "unique_snapshot_commits": self.unique_commits,
            "unique_blobs": self.unique_blobs,
            "binary_blobs": self.binary_blobs,
            "blobs_over_size_limit": self.large_blobs,
            "max_blob_bytes": self.max_blob_bytes,
            "submodule_entries": self.submodule_entries,
            "symlink_entries": self.symlink_entries,
            "files_generated_by_repository_marker": self.generated_by_marker,
        }


# --- Dates -------------------------------------------------------------------------------


def _date(value: Any) -> date:
    return value if isinstance(value, date) else date.fromisoformat(str(value))


def quarter_dates(first: date, last: date) -> list[date]:
    """`first`, then every third month after it, up to and including `last`."""
    out: list[date] = []
    year, month = first.year, first.month
    while date(year, month, first.day) <= last:
        out.append(date(year, month, first.day))
        month += 3
        if month > 12:
            year, month = year + 1, month - 12
    return out


def planned_dates(settings: Mapping[str, Any]) -> tuple[list[tuple[date, str]], list[str]]:
    """The dated snapshots (date, role) from the settings, sorted, and notes on merged dates.

    An extra date must be the sponsor date (`ai_evidence.sponsor_date`), because the
    snapshot roles are fixed: quarter, sponsor_date, end. A date that is both a quarter
    and the sponsor date is one row with the role `sponsor_date`.
    """
    config = settings["repository"]["snapshots"]
    sponsor = _date(settings["repository"]["ai_evidence"]["sponsor_date"])
    roles: dict[date, str] = {
        d: ROLE_QUARTER
        for d in quarter_dates(_date(config["first_quarter"]), _date(config["last_quarter"]))
    }
    merged: list[str] = []
    for value in config.get("extra_dates") or []:
        extra = _date(value)
        if extra != sponsor:
            raise CodeXrayError(
                f"snapshot extra date {extra} is not the sponsor date {sponsor}; a snapshot "
                "role is one of quarter, sponsor_date or end"
            )
        if roles.get(extra) == ROLE_QUARTER:
            merged.append(extra.isoformat())
        roles[extra] = ROLE_SPONSOR
    return sorted(roles.items()), merged


def _midnight(day: date) -> int:
    return int(datetime(day.year, day.month, day.day, tzinfo=UTC).timestamp())


def resolve(
    chain: Sequence[tuple[int, str]],
    planned: Sequence[tuple[date, str]],
    include_end: bool,
) -> tuple[list[Snapshot], list[tuple[str, str]]]:
    """Snapshots for `planned` dates over END's first-parent `chain` (newest first, each
    item the committer timestamp and the commit id), plus the dates skipped and why."""
    if not chain:
        raise CodeXrayError("END has no first-parent history")
    end_ts, end_sha = chain[0]
    end_day = datetime.fromtimestamp(end_ts, tz=UTC).date()
    out: list[Snapshot] = []
    skipped: list[tuple[str, str]] = []
    for day, role in planned:
        if day >= end_day:
            why = "on END's own date" if day == end_day else "later than END's date"
            skipped.append((day.isoformat(), f"{why} ({end_day.isoformat()})"))
            continue
        cutoff = _midnight(day)
        sha = next((sha for ts, sha in chain if ts < cutoff), None)
        if sha is None:
            skipped.append((day.isoformat(), "no mainline commit before this date"))
            continue
        out.append(Snapshot(day, role, sha))
    if include_end:
        out.append(Snapshot(end_day, ROLE_END, end_sha))
    return out, skipped


def first_parent_chain(clone_dir: Path, end_sha: str) -> list[tuple[int, str]]:
    """(committer timestamp, commit id) for each first-parent commit, END first."""
    tokens = git.rev_list(clone_dir, end_sha, "--first-parent", "--timestamp")
    return [(int(tokens[i]), git.require_sha(tokens[i + 1])) for i in range(0, len(tokens), 2)]


# --- Files -------------------------------------------------------------------------------


def _header_patterns(markers: Iterable[str]) -> list[tuple[str, re.Pattern[bytes]]]:
    """A header marker matches as a whole word, in the case written in the settings."""
    return [
        (m, re.compile(rb"(?<![\w@])" + re.escape(m.encode("utf-8")) + rb"(?!\w)")) for m in markers
    ]


def count_lines(content: bytes) -> int:
    """Lines in a blob: newlines, plus one for a last line without a newline."""
    if not content:
        return 0
    return content.count(b"\n") + (0 if content.endswith(b"\n") else 1)


def blob_facts(
    content: bytes,
    probe_bytes: int,
    header_lines: int,
    header_patterns: Sequence[tuple[str, re.Pattern[bytes]]],
) -> BlobFacts:
    if b"\0" in content[:probe_bytes]:
        return BlobFacts(None, True, False, None)
    head = b"\n".join(content.split(b"\n", header_lines)[:header_lines])
    marker = next((name for name, pattern in header_patterns if pattern.search(head)), None)
    return BlobFacts(count_lines(content), False, False, marker)


def _language(path: str, by_extension: Mapping[str, Any]) -> str | None:
    ext = os.path.splitext(path.rsplit("/", 1)[-1])[1].lower()
    entry = by_extension.get(ext) if ext else None
    return entry["language"] if entry else None


def _attribute_markers(
    clone_dir: Path, sha: str, markers: Sequence[str], paths: Sequence[str]
) -> dict[str, str]:
    """path -> the first attribute marker set on it in the tree of `sha`."""
    found = git.check_attr(clone_dir, sha, markers, paths)
    out: dict[str, str] = {}
    for path, values in found.items():
        for marker in markers:
            if values.get(marker) in history._SET_VALUES:
                out[path] = marker
                break
    return out


def _insert(con: duckdb.DuckDBPyConnection, table: str, rows: list[tuple]) -> None:
    if not rows:
        return
    columns = _COLUMNS[table]
    values = [list(column) for column in zip(*rows, strict=True)]
    names = ", ".join(name for name, _ in columns)
    select = ", ".join(f"unnest(${i}::{kind}[])" for i, (_, kind) in enumerate(columns, 1))
    con.execute(f'INSERT INTO "{table}" ({names}) SELECT {select}', values)


# --- The pass ----------------------------------------------------------------------------


def write(
    con: duckdb.DuckDBPyConnection,
    clone_dir: Path,
    repo: str,
    end_sha: str,
    settings: Mapping[str, Any],
) -> SnapshotSummary:
    """Resolve the snapshot dates and write `snapshots` and `snapshot_files` for `repo`.

    Rows already stored for `repo` in these two tables are replaced, in one transaction.
    """
    git.require_sha(end_sha)
    config = settings["repository"]["snapshots"]
    max_bytes = int(config["max_blob_bytes"])
    probe_bytes = int(config["binary_probe_bytes"])
    header_lines = int(config["header_marker_lines"])
    rules = (settings.get("labels") or labels.load_rules())["path_classes"]
    by_extension = settings["grammars"]["by_extension"]
    markers = settings["repository"]["cleaning"].get("generated_markers") or []
    attr_markers = [m for m in markers if history._ATTRIBUTE_NAME.match(m)]
    header_patterns = _header_patterns(m for m in markers if m not in attr_markers)

    planned, merged_dates = planned_dates(settings)
    chain = first_parent_chain(clone_dir, end_sha)
    resolved, skipped = resolve(chain, planned, bool(config.get("include_end", True)))
    del chain

    # The files of each unique snapshot commit, then every unique blob read once.
    commits = sorted({s.sha for s in resolved})
    trees: dict[str, list[git.TreeEntry]] = {}
    submodules = symlinks = 0
    for sha in commits:
        files = []
        for entry in git.ls_tree(clone_dir, sha):
            if entry.kind != "blob":
                submodules += 1
            elif entry.mode == _SYMLINK_MODE:
                symlinks += 1
            else:
                files.append(entry)
        trees[sha] = files

    sizes: dict[str, int] = {}
    for files in trees.values():
        for entry in files:
            sizes[entry.object_id] = entry.size or 0
    facts: dict[str, BlobFacts] = {
        blob: BlobFacts(None, False, True, None) for blob, size in sizes.items() if size > max_bytes
    }
    to_read = sorted(blob for blob, size in sizes.items() if size <= max_bytes)
    for item in git.cat_file(clone_dir, to_read):
        if item.content is None or item.kind != "blob":
            raise CodeXrayError(f"blob {item.object_id} could not be read from the clone")
        facts[item.object_id] = blob_facts(item.content, probe_bytes, header_lines, header_patterns)

    file_rows: list[tuple] = []
    totals: dict[str, tuple[int, int]] = {}
    generated_rows = 0
    for sha in commits:
        files = trees.pop(sha)
        by_attr = _attribute_markers(clone_dir, sha, attr_markers, [e.path for e in files])
        line_total = 0
        for entry in files:
            fact = facts[entry.object_id]
            marker = by_attr.get(entry.path) or fact.header_marker
            label = labels.classify_path(entry.path, rules, marker is not None)
            reason = f"{label.reason} ({marker})" if marker is not None else label.reason
            generated_rows += marker is not None
            line_total += fact.lines or 0
            file_rows.append(
                (
                    repo,
                    sha,
                    entry.path,
                    entry.object_id,
                    fact.lines,
                    _language(entry.path, by_extension),
                    label.path_class,
                    reason,
                )
            )
        totals[sha] = (len(files), line_total)

    snapshots = [
        Snapshot(s.snapshot_date, s.role, s.sha, *totals[s.sha])
        for s in sorted(resolved, key=lambda s: s.snapshot_date)
    ]
    snapshot_rows = [
        (repo, s.snapshot_date, s.sha, s.role, s.file_count, s.line_count) for s in snapshots
    ]
    file_rows.sort(key=lambda r: (r[1], r[2]))

    con.execute("BEGIN TRANSACTION")
    try:
        for table, rows in (("snapshots", snapshot_rows), ("snapshot_files", file_rows)):
            con.execute(f'DELETE FROM "{table}" WHERE repo = ?', [repo])
            _insert(con, table, rows)
        con.execute("COMMIT")
    except BaseException:
        con.execute("ROLLBACK")
        raise

    merged = [
        (d, "the sponsor date is also a quarter date; one row with the role sponsor_date")
        for d in merged_dates
    ]
    summary = SnapshotSummary(
        snapshots=snapshots,
        skipped=skipped,
        merged=merged,
        rows={"snapshots": len(snapshot_rows), "snapshot_files": len(file_rows)},
        unique_commits=len(commits),
        unique_blobs=len(sizes),
        binary_blobs=sum(1 for f in facts.values() if f.binary),
        large_blobs=sum(1 for f in facts.values() if f.too_large),
        submodule_entries=submodules,
        symlink_entries=symlinks,
        generated_by_marker=generated_rows,
        max_blob_bytes=max_bytes,
    )
    summary.limits = _limits(summary, probe_bytes, header_lines)
    return summary


def _limits(summary: SnapshotSummary, probe_bytes: int, header_lines: int) -> list[str]:
    out: list[str] = []
    for day, why in summary.skipped:
        out.append(f"The snapshot date {day} was skipped: {why}.")
    for day, why in summary.merged:
        out.append(f"The snapshot date {day} was merged: {why}.")
    out.append(
        "Each dated snapshot is the last mainline commit, walking back from END, whose "
        "committer date is before 00:00 UTC on that date; the END snapshot is dated by "
        "END's committer date in UTC."
    )
    out.append(
        f"Lines are not counted for binary files (a NUL byte in the first {probe_bytes} "
        f"bytes, {summary.binary_blobs} unique blobs) or for files over "
        f"{summary.max_blob_bytes} bytes ({summary.large_blobs} unique blobs, not read); "
        "their rows have no line count."
    )
    if summary.submodule_entries or summary.symlink_entries:
        out.append(
            f"Submodule links ({summary.submodule_entries}) and symbolic links "
            f"({summary.symlink_entries}), summed over the snapshot commits, are not file "
            "rows."
        )
    out.append(
        "Generated code is recognised from the repository's own markers (git attributes at "
        f"each snapshot commit, and header markers in the first {header_lines} lines of a "
        "file) before any path rule; files without a marker are classed by path rules, "
        "which are initial guesses."
    )
    return out
