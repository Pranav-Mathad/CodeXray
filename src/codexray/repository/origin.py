"""The `line_origin` and `prs` tables of Stage 1 (spec.md §5.6, §5.7).

`write_line_origin` blames every production file at END and credits each line to its
landed change: one first-parent commit is one landed change (spec.md §5.2), so a line last
touched by a side-branch commit is credited to the first-parent commit that brought that
commit into the mainline. The mapping comes from git's parent graph, read in one call.

`write_prs` fetches the pull requests behind the changes in `structural_events` (the
changes the bonus labels, spec.md §12.3), cached in the run folder, so a re-run needs no
network. With no token, another host, or no network, the table is empty or partial and
the run is still complete; the summary says how many were asked for and stored.

Both return a summary for the manifest. Neither holds clock time or local paths.
"""

from __future__ import annotations

import csv
import json
import os
import tempfile
from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import duckdb

from codexray.core.errors import CodeXrayError
from codexray.repository import git, line_origin, prs

LINE_ORIGIN_COLUMNS = (
    ("repo", "VARCHAR"),
    ("snapshot_sha", "VARCHAR"),
    ("path", "VARCHAR"),
    ("start_line", "INTEGER"),
    ("end_line", "INTEGER"),
    ("commit_sha", "VARCHAR"),
    ("era", "VARCHAR"),
    ("ai_label", "VARCHAR"),
)
PR_CACHE_DIR = "pr-cache"
SCOPE_STRUCTURAL = "structural_events"
SCOPE_NONE = "none"


# --- Bulk insert -------------------------------------------------------------------------


def load_rows(
    con: duckdb.DuckDBPyConnection,
    table: str,
    columns: Sequence[tuple[str, str]],
    rows: Sequence[tuple],
) -> None:
    """Bulk-insert rows through a temporary file: text quoted, numbers bare, None empty.

    The same as `load_rows` in the model stage. Kept here rather than imported, so this
    stage does not depend on a later one, and a change to that copy cannot change what this
    stage writes without changing this stage's source digest (and so its params_hash).
    """
    if not rows:
        return
    names = ", ".join(name for name, _ in columns)
    spec = ", ".join(f"'{name}': '{kind}'" for name, kind in columns)
    with tempfile.TemporaryDirectory(prefix="codexray-repository-") as scratch:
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


# --- Line origin -------------------------------------------------------------------------


@dataclass
class LineOriginSummary:
    """What `write_line_origin` did, for the manifest."""

    files_blamed: int
    files_without_lines: int  # binary or empty: blame gives no line
    files_line_count_mismatch: list[str]  # blamed lines differ from snapshot_files.lines
    ranges: int
    lines: int
    lines_by_era: dict[str, int]
    lines_by_ai_label: dict[str, int]
    blamed_commits: int
    blamed_commits_on_mainline: int
    blamed_commits_mapped: int  # side-branch commits credited to their landed change
    blamed_commits_unmapped: int
    lines_left_out: int
    sponsor_date: date
    restructuring_commits_skipped: int
    limits: list[str] = field(default_factory=list)

    def coverage(self) -> dict[str, Any]:
        return {
            "snapshot": "end",
            "files_blamed": self.files_blamed,
            "files_without_lines": self.files_without_lines,
            "files_line_count_mismatch": self.files_line_count_mismatch,
            "ranges": self.ranges,
            "lines": self.lines,
            "lines_by_era": self.lines_by_era,
            "lines_by_ai_label": self.lines_by_ai_label,
            "blamed_commits": self.blamed_commits,
            "blamed_commits_on_mainline": self.blamed_commits_on_mainline,
            "blamed_commits_mapped_to_landed_change": self.blamed_commits_mapped,
            "blamed_commits_unmapped": self.blamed_commits_unmapped,
            "lines_left_out": self.lines_left_out,
            "era_boundary": f"{self.sponsor_date.isoformat()}T00:00:00Z",
            "ignore_revs_commits": self.restructuring_commits_skipped,
        }


def era_names(sponsor: date) -> tuple[str, str]:
    """(before, after) labels for the sponsor date, such as `before_2025_03`."""
    suffix = f"{sponsor.year:04d}_{sponsor.month:02d}"
    return f"before_{suffix}", f"after_{suffix}"


def landed_changes(clone_dir: Path, end_sha: str) -> dict[str, str]:
    """Every commit reachable from END, mapped to the first-parent commit that brought it
    into the mainline. A first-parent commit maps to itself.

    The mainline is walked oldest first. Each first-parent commit takes every commit
    reachable through its other parents that no earlier mainline commit reaches, which is
    exactly what its merge brought in. The result does not depend on the walk order inside
    one merge, so two runs give the same map.
    """
    out = git.run(clone_dir, ["rev-list", "--parents", git.require_sha(end_sha)]).stdout
    parents: dict[str, list[str]] = {}
    for line in out.decode("ascii").splitlines():
        ids = line.split()
        if ids:
            parents[ids[0]] = ids[1:]
    if end_sha not in parents:
        raise CodeXrayError(f"git rev-list did not list {end_sha}")

    mainline: list[str] = []
    current: str | None = end_sha
    while current is not None:
        mainline.append(current)
        first = parents.get(current) or []
        current = first[0] if first else None

    landed: dict[str, str] = {}
    for main in reversed(mainline):
        landed[main] = main
        stack = list(parents[main][1:])
        while stack:
            commit = stack.pop()
            if commit in landed:
                continue
            landed[commit] = main
            stack.extend(parents.get(commit) or [])
    return landed


def write_line_origin(
    con: duckdb.DuckDBPyConnection,
    clone_dir: Path,
    repo: str,
    end_sha: str,
    ignore_revs_file: Path,
    restructuring_commits: int,
    settings: Mapping[str, Any],
) -> LineOriginSummary:
    """Blame every production file at END and write `line_origin`, sorted by path and line.

    `ignore_revs_file` must already be written; it is passed to git as an absolute path,
    because git runs inside the clone. Rows already stored for `repo` are replaced.
    """
    repo_settings = settings["repository"]
    workers = int(repo_settings["line_origin"]["workers"])
    sponsor = date.fromisoformat(str(repo_settings["ai_evidence"]["sponsor_date"]))
    boundary = datetime(sponsor.year, sponsor.month, sponsor.day)
    before, after = era_names(sponsor)

    files = con.execute(
        "SELECT f.path, f.lines FROM snapshot_files f "
        "JOIN snapshots s ON s.repo = f.repo AND s.snapshot_sha = f.snapshot_sha "
        "WHERE f.repo = ? AND f.snapshot_sha = ? AND s.role = 'end' "
        "AND f.path_class = 'production' AND f.lines IS NOT NULL ORDER BY f.path",
        [repo, end_sha],
    ).fetchall()
    expected = {path: lines for path, lines in files}
    commits = {
        sha: (when, label)
        for sha, when, label in con.execute(
            "SELECT sha, committer_date, ai_label FROM commits WHERE repo = ?", [repo]
        ).fetchall()
    }

    blamed = line_origin.blame_files(
        clone_dir, end_sha, sorted(expected), ignore_revs_file.resolve(), workers
    )
    landed = landed_changes(clone_dir, end_sha)

    rows: list[tuple] = []
    blamed_lines: Counter[str] = Counter()
    unmapped: set[str] = set()
    left_out = 0
    for r in blamed:  # sorted by (path, start_line)
        size = r.end_line - r.start_line + 1
        blamed_lines[r.path] += size
        change = landed.get(r.commit_sha)
        if change is None or change not in commits:
            unmapped.add(r.commit_sha)
            left_out += size
            continue
        when, label = commits[change]
        era = before if when < boundary else after
        last = rows[-1] if rows else None
        if last and last[2] == r.path and last[4] + 1 == r.start_line and last[5] == change:
            rows[-1] = (*last[:4], r.end_line, *last[5:])
            continue
        rows.append((repo, end_sha, r.path, r.start_line, r.end_line, change, era, label))

    con.execute("BEGIN TRANSACTION")
    try:
        con.execute("DELETE FROM line_origin WHERE repo = ?", [repo])
        load_rows(con, "line_origin", LINE_ORIGIN_COLUMNS, rows)
        con.execute("COMMIT")
    except BaseException:
        con.execute("ROLLBACK")
        raise

    by_era: Counter[str] = Counter({before: 0, after: 0})
    by_label: Counter[str] = Counter()
    for row in rows:
        size = row[4] - row[3] + 1
        by_era[row[6]] += size
        by_label[row[7]] += size
    commit_ids = {r.commit_sha for r in blamed}
    on_mainline = sum(1 for c in commit_ids if landed.get(c) == c and c in commits)
    mismatch = sorted(p for p, n in expected.items() if blamed_lines.get(p, 0) != n)
    summary = LineOriginSummary(
        files_blamed=len(expected),
        files_without_lines=sum(1 for p in expected if p not in blamed_lines),
        files_line_count_mismatch=mismatch,
        ranges=len(rows),
        lines=sum(by_era.values()),
        lines_by_era=dict(sorted(by_era.items())),
        lines_by_ai_label=dict(sorted(by_label.items())),
        blamed_commits=len(commit_ids),
        blamed_commits_on_mainline=on_mainline,
        blamed_commits_mapped=len(commit_ids) - on_mainline - len(unmapped),
        blamed_commits_unmapped=len(unmapped),
        lines_left_out=left_out,
        sponsor_date=sponsor,
        restructuring_commits_skipped=restructuring_commits,
    )
    summary.limits = _line_origin_limits(summary)
    return summary


def _line_origin_limits(s: LineOriginSummary) -> list[str]:
    out = [
        "Line origin is the last change to touch each line of a production file at END "
        f"(git blame, skipping the {s.restructuring_commits_skipped} planned-restructuring "
        "commits in the ignore-revs file). That is not always the change that first wrote "
        "the line.",
        "A line last touched by a side-branch commit is credited to the first-parent commit "
        f"that brought it into the mainline: {s.blamed_commits_mapped} of the "
        f"{s.blamed_commits} blamed commits were credited this way.",
        f"A line's era is before or after the sponsor date ({s.sponsor_date.isoformat()}, "
        "00:00 UTC), by the committer date of its landed change; its AI label is that "
        "change's label, and a change without an explicit marker is no AI signal.",
    ]
    if s.blamed_commits_unmapped:
        out.append(
            f"{s.blamed_commits_unmapped} blamed commits could not be credited to a landed "
            f"change; their {s.lines_left_out} lines are left out of line_origin."
        )
    if s.files_line_count_mismatch:
        out.append(
            f"For {len(s.files_line_count_mismatch)} files the blamed lines differ from the "
            "line count in snapshot_files; they are listed in coverage.line_origin."
        )
    return out


# --- Pull requests -----------------------------------------------------------------------


@dataclass
class PrSummary:
    """What `write_prs` did, for the manifest."""

    scope: str
    status: str  # fetched | cache_only_no_token | host_not_supported | scope_none
    candidates: int  # numbers in scope, before the upper bound
    max_fetched: int
    asked: int
    stored: int
    unknown_to_host: int
    not_fetched: int  # refused, rate-limited, network failure, or no token
    limits: list[str] = field(default_factory=list)

    def coverage(self) -> dict[str, Any]:
        return {
            "scope": self.scope,
            "status": self.status,
            "candidates": self.candidates,
            "max_fetched": self.max_fetched,
            "left_out_by_upper_bound": max(0, self.candidates - self.max_fetched),
            "asked": self.asked,
            "stored": self.stored,
            "unknown_to_host": self.unknown_to_host,
            "not_fetched": self.not_fetched,
            "cache": PR_CACHE_DIR,
        }

    @classmethod
    def from_coverage(cls, coverage: Mapping[str, Any]) -> PrSummary:
        """The summary a manifest's `coverage["prs"]` was written from, with its limits."""
        summary = cls(
            scope=str(coverage["scope"]),
            status=str(coverage["status"]),
            candidates=int(coverage["candidates"]),
            max_fetched=int(coverage["max_fetched"]),
            asked=int(coverage["asked"]),
            stored=int(coverage["stored"]),
            unknown_to_host=int(coverage["unknown_to_host"]),
            not_fetched=int(coverage["not_fetched"]),
        )
        summary.limits = _pr_limits(summary)
        return summary


def url_host(repo_url: str) -> str | None:
    """The host of a repository URL (`scheme://host/...` or `user@host:path`), lower case;
    None for a local folder."""
    if "://" in repo_url:
        return (urlparse(repo_url).hostname or "").lower() or None
    if Path(repo_url).exists():
        return None
    head, sep, _ = repo_url.partition(":")
    if not sep:
        return None
    return head.rsplit("@", 1)[-1].lower() or None


def _footer_patterns(settings: Mapping[str, Any], groups: Sequence[str]) -> list[str]:
    rules = settings.get("labels") or {}
    strong = rules.get("strong_markers") or {}
    return [entry["pattern"] for group in groups for entry in strong.get(group) or []]


def _offline(url: str, headers: dict) -> tuple[int, Any]:
    """A fetch that never reaches the host, so only cached pull requests are read."""
    raise OSError("fetching is off for this run")


def write_prs(
    con: duckdb.DuckDBPyConnection,
    repo: str,
    repo_url: str,
    run_root: Path,
    settings: Mapping[str, Any],
) -> PrSummary:
    """Fetch (or read from the run's cache) the pull requests in scope and write `prs`."""
    config = settings["repository"]["prs"]
    scope = str(config["scope"])
    max_fetched = int(config["max_fetched"])
    if scope not in (SCOPE_STRUCTURAL, SCOPE_NONE):
        raise CodeXrayError(
            f"settings repository.prs.scope is '{scope}'; use '{SCOPE_STRUCTURAL}' or "
            f"'{SCOPE_NONE}'"
        )

    numbers: list[int] = []
    if scope == SCOPE_STRUCTURAL:
        numbers = [
            row[0]
            for row in con.execute(
                "SELECT DISTINCT c.pr_number FROM structural_events s "
                "JOIN commits c ON c.repo = s.repo AND c.sha = s.sha "
                "WHERE s.repo = ? AND c.pr_number IS NOT NULL ORDER BY 1",
                [repo],
            ).fetchall()
        ]
    asked = numbers[:max_fetched]

    host = str(config["host"]).lower()
    token = (os.environ.get(str(config["token_env"])) or "").strip() or None
    if scope == SCOPE_NONE:
        status = "scope_none"
    elif url_host(repo_url) != host:
        status = "host_not_supported"
    else:
        status = "fetched" if token else "cache_only_no_token"
    if status in ("scope_none", "host_not_supported"):
        asked = []

    found: list[prs.PullRequest] = []
    cache_dir = run_root / PR_CACHE_DIR
    if asked:
        found = prs.fetch_prs(
            repo,
            asked,
            cache_dir,
            token=token,
            api_url=str(config["api_url"]),
            api_headers={str(k): str(v) for k, v in (config.get("api_headers") or {}).items()},
            footer_patterns=_footer_patterns(settings, config["footer_marker_groups"]),
            fetch=None if token else _offline,
        )
    unknown = sum(1 for n in asked if _cached_missing(cache_dir / f"{n}.json"))
    rows = [
        (repo, p.number, p.title, p.description, p.linked_issues, p.review_count, p.checks,
         p.ai_footer)
        for p in sorted(found, key=lambda p: p.number)
    ]  # fmt: skip

    con.execute("BEGIN TRANSACTION")
    try:
        con.execute("DELETE FROM prs WHERE repo = ?", [repo])
        if rows:
            con.executemany(
                "INSERT INTO prs (repo, pr_number, title, description, linked_issues, "
                "review_count, checks, ai_footer) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                rows,
            )
        con.execute("COMMIT")
    except BaseException:
        con.execute("ROLLBACK")
        raise

    summary = PrSummary(
        scope=scope,
        status=status,
        candidates=len(numbers),
        max_fetched=max_fetched,
        asked=len(asked),
        stored=len(rows),
        unknown_to_host=unknown,
        not_fetched=len(asked) - len(rows) - unknown,
    )
    summary.limits = _pr_limits(summary)
    return summary


def _cached_missing(path: Path) -> bool:
    """True when the cache holds this number as unknown to the host (see prs.py)."""
    if not path.is_file():
        return False
    return bool(json.loads(path.read_text(encoding="utf-8")).get("missing"))


def _pr_limits(s: PrSummary) -> list[str]:
    if s.status == "scope_none":
        return ["Pull requests are not fetched (settings: repository.prs.scope is none)."]
    if s.status == "host_not_supported":
        return [
            "Pull requests are not fetched: the repository is not on the host the fetcher "
            "supports (settings: repository.prs.host). The prs table is empty."
        ]
    out = [
        "Pull requests are fetched only for the landed changes in structural_events that "
        f"carry a pull-request number ({s.candidates}), at most {s.max_fetched}: one pull "
        "request costs three or more host requests, so fetching every pull request does not "
        f"fit the host's rate limit. {s.asked} were asked for and {s.stored} stored."
    ]
    if s.candidates > s.asked:
        out.append(
            f"{s.candidates - s.asked} pull requests in scope were not asked for because of "
            "the upper bound (settings: repository.prs.max_fetched); the lowest numbers "
            "were kept."
        )
    if s.unknown_to_host:
        out.append(f"{s.unknown_to_host} pull-request numbers are unknown to the host.")
    if s.not_fetched:
        why = (
            "no token was set, so only cached pull requests were read"
            if s.status == "cache_only_no_token"
            else "the host refused or rate-limited the requests, or the network failed"
        )
        out.append(f"{s.not_fetched} pull requests are missing: {why}.")
    return out
