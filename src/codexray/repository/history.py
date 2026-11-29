"""The history pass (spec.md §5.2, §5.3, §5.4, §5.8).

One `git log` over the mainline up to END_SHA, read as a stream, becomes the rows of six
tables: `commits`, `file_changes`, `path_map`, `structural_events`, `ai_events` and
`monthly_metrics`. One first-parent commit is one landed change.

- Dates: the committer date drives every month and window; the author date is kept. Both
  are stored in UTC without a zone. Nothing here reads the clock.
- Renames: `path_map` is built by walking the log in its own order (newest first, each
  commit's diff against its first parent), never by date. Every historical path maps to its
  path at END, or to `<deleted>`.
- Flags are set, never deleted: bot, noise, restructuring label, path class and identity
  come from `labels`, with patterns from `settings/labels.yaml` and thresholds from
  `settings/repository.yaml`.
- AI evidence comes from explicit markers only. A commit without one is `no_ai_signal`.

`mine()` writes all six tables for one repo and can be called again on the same database:
it replaces that repo's rows, so the result is the same and nothing is duplicated.
"""

from __future__ import annotations

import math
import re
from collections.abc import Iterable, Iterator, Mapping, Sequence
from dataclasses import asdict, dataclass, field
from datetime import UTC, date, datetime
from fnmatch import fnmatchcase
from pathlib import Path
from typing import Any

import duckdb

from codexray.core.errors import CodeXrayError
from codexray.repository import git, labels

DELETED = "<deleted>"
INSTRUCTION_FILE_EVENT = "instruction_file_added"
ATTRIBUTED_EVENT = "ai_attributed"
TABLES = (
    "commits",
    "file_changes",
    "path_map",
    "structural_events",
    "ai_events",
    "monthly_metrics",
)

# One header per commit: a record separator, then fields split by a unit separator. The
# message body comes last, so nothing inside it can shift the other fields. `%aN`, `%aE`,
# `%cN` and `%cE` apply `.mailmap`.
_FIELDS = ("%H", "%P", "%aN", "%aE", "%at", "%cN", "%cE", "%ct", "%s", "%B")
LOG_FORMAT = "--format=%x1e" + "%x1f".join(_FIELDS)

# A git attribute name; settings markers of this shape are read with `git check-attr`.
_ATTRIBUTE_NAME = re.compile(r"^[A-Za-z0-9_.][-A-Za-z0-9_.]*$")
_SET_VALUES = frozenset({"set", "true"})
_UNRESOLVED = ""  # walking back: the path did not exist before this commit
_INT32_MAX = 2**31 - 1


@dataclass
class Change:
    status: str  # A | M | D | R | C | T
    path: str  # the path after the commit; for D, the deleted path
    old_path: str | None  # for R and C
    added: int | None = None  # None for binary files
    deleted: int | None = None
    canonical: str = ""


@dataclass
class Commit:
    sha: str
    parents: list[str]
    author_name: str
    author_email: str
    author_date: datetime
    committer_name: str
    committer_email: str
    committer_date: datetime
    subject: str
    message: str
    changes: dict[str, Change] = field(default_factory=dict)
    duplicate_paths: int = 0


@dataclass(frozen=True)
class Adoption:
    """The two dates shown wherever the bonus appears (spec.md §5.4)."""

    sponsor_date: date
    detected_date: date | None  # the earlier of the two components below
    detected_by: str | None  # instruction_file | strong_changes
    instruction_file_date: date | None
    instruction_file_sha: str | None
    instruction_file_path: str | None
    strong_changes_month: date | None  # first day of the first month at the threshold
    strong_changes_min_per_month: int

    def as_dict(self) -> dict[str, Any]:
        return {
            key: value.isoformat() if isinstance(value, date) else value
            for key, value in asdict(self).items()
        }


@dataclass(frozen=True)
class HistorySummary:
    """What `mine()` did, for the manifest. Contains no clock time and no local paths."""

    repo: str
    end_sha: str
    end_committer_date: datetime
    merge_heavy: bool
    first_parent_commits: int
    first_parent_merges: int
    log_command: list[str]
    rows: dict[str, int]
    unresolved_renames: int  # changes whose path could not be followed to END
    duplicate_paths: int  # a path listed twice in one commit's diff (merged into one row)
    git_warnings: list[str]
    adoption: Adoption


# --- Command -----------------------------------------------------------------------------


def merge_counts(clone_dir: Path, end_sha: str) -> tuple[int, int]:
    """(first-parent commits, of which merges) up to `end_sha`."""
    total = git.rev_list_count(clone_dir, end_sha, "--first-parent")
    merges = git.rev_list_count(clone_dir, end_sha, "--first-parent", "--merges")
    return total, merges


def is_merge_heavy(total: int, merges: int, settings: Mapping[str, Any]) -> bool:
    """True when merges are more than `merge_heavy_min_share` of the mainline commits."""
    share = settings["repository"]["git"]["merge_heavy_min_share"]
    return total > 0 and merges / total > share


def log_args(settings: Mapping[str, Any], merge_heavy: bool) -> list[str]:
    """The `git log` flags: `git.log_args`, plus `merge_heavy_extra_args` when needed."""
    config = settings["repository"]["git"]
    args = list(config["log_args"])
    if merge_heavy:
        args += [arg for arg in config["merge_heavy_extra_args"] if arg not in args]
    return args


def log_config(settings: Mapping[str, Any], end_sha: str) -> list[str]:
    """The `-c` flags for the history pass: the settings, then `.mailmap` and
    `.gitattributes` read from END, so identities and binary detection follow END."""
    git.require_sha(end_sha)
    return git.settings_config(settings) + git.config_args(
        [("mailmap.blob", f"{end_sha}:.mailmap"), ("attr.tree", end_sha)]
    )


# --- Parsing -----------------------------------------------------------------------------


def _timestamp(text: str) -> datetime:
    return datetime.fromtimestamp(int(text), tz=UTC).replace(tzinfo=None)


def _header(body: bytes) -> Commit:
    fields = body.decode("utf-8", errors="replace").split("\x1f", len(_FIELDS) - 1)
    if len(fields) != len(_FIELDS):
        raise git.GitError(f"unexpected commit header in git log output: {fields[:1]!r}")
    sha, parents, an, ae, at, cn, ce, ct, subject, message = fields
    return Commit(
        sha=git.require_sha(sha),
        parents=parents.split(),
        author_name=an,
        author_email=ae,
        author_date=_timestamp(at),
        committer_name=cn,
        committer_email=ce,
        committer_date=_timestamp(ct),
        subject=subject,
        message=message.rstrip("\n"),
    )


def _count(text: bytes) -> int | None:
    return None if text == b"-" else int(text)


def parse_log(tokens: Iterable[bytes]) -> Iterator[Commit]:
    """Commits from the NUL-separated output of `git log -z --raw --numstat`, in log order.

    Raw records give the status and paths of each change; numstat records give its line
    counts. Both are keyed by the path after the commit.
    """
    stream = iter(tokens)
    current: Commit | None = None
    for token in stream:
        token = token.lstrip(b"\n")
        if not token:
            continue
        if token[:1] == b"\x1e":
            if current is not None:
                yield current
            current = _header(token[1:])
        elif current is None:
            raise git.GitError("git log output did not start with a commit header")
        elif token[:1] == b":":
            meta = token.decode("ascii", errors="replace")
            if meta.startswith("::"):
                raise git.GitError(
                    f"combined diff for {current.sha}; the history pass needs first-parent diffs"
                )
            code = meta.split()[-1][:1]
            if code in ("R", "C"):
                old_path: str | None = git.decode_path(next(stream))
                path = git.decode_path(next(stream))
            else:
                old_path = None
                path = git.decode_path(next(stream))
            if path in current.changes:
                current.duplicate_paths += 1
            else:
                current.changes[path] = Change(code, path, old_path)
        else:
            added, deleted, raw_path = token.split(b"\t", 2)
            if raw_path:
                path = git.decode_path(raw_path)
            else:
                next(stream)  # the old path of a rename or copy
                path = git.decode_path(next(stream))
            change = current.changes.get(path)
            if change is None:
                change = current.changes[path] = Change("M", path, None)
            a, d = _count(added), _count(deleted)
            if change.added is None and change.deleted is None:
                change.added, change.deleted = a, d
            elif a is not None and d is not None:
                change.added = (change.added or 0) + a
                change.deleted = (change.deleted or 0) + d
    if current is not None:
        yield current


# --- Rename walk -------------------------------------------------------------------------


class PathWalk:
    """Follows every path to its path at END, walking commits newest first.

    `state` is the mapping for the tree just after the commit being read; `first` keeps the
    first answer found for each path, which is the meaning of its most recent use.
    """

    def __init__(self) -> None:
        self.state: dict[str, str] = {}
        self.first: dict[str, str] = {}
        self.unresolved = 0

    def _after(self, path: str) -> str:
        value = self.state.get(path)
        if value is None:  # no later commit touches it, so it exists at END
            self.state[path] = path
            self.first.setdefault(path, path)
            return path
        if value == _UNRESOLVED:
            self.unresolved += 1
            return DELETED
        return value

    def step(self, changes: Sequence[Change]) -> None:
        """Set `canonical` on each change, then move the state to before the commit."""
        for change in changes:
            change.canonical = DELETED if change.status == "D" else self._after(change.path)
        before: dict[str, str] = {}
        for change in changes:
            if change.status in ("A", "R", "C"):
                before[change.path] = _UNRESOLVED
        for change in changes:
            if change.status == "R" and change.old_path is not None:
                before[change.old_path] = change.canonical
            elif change.status == "D":
                before[change.path] = DELETED
            elif change.status not in ("A", "R", "C"):
                before[change.path] = change.canonical
        for path, value in before.items():
            self.state[path] = value
            if value != _UNRESOLVED:
                self.first.setdefault(path, value)


# --- Labels ------------------------------------------------------------------------------


def _pr_number(subject: str, patterns: Sequence[str]) -> int | None:
    text = subject.strip()
    for pattern in patterns:
        match = re.search(pattern, text)
        if match:
            number = int(match.group(1))
            return number if 0 < number <= _INT32_MAX else None
    return None


def _instruction_patterns(settings: Mapping[str, Any]) -> list[list[str]]:
    return [p.split("/") for p in settings["repository"]["ai_evidence"]["agent_instruction_files"]]


def is_instruction_file(path: str, patterns: Sequence[Sequence[str]]) -> bool:
    """True if the path matches one agent instruction file pattern, segment by segment.

    A pattern of one segment matches a file or folder name at any depth: `RULES.md`
    matches `RULES.md` and `web/RULES.md`; `.tool*` matches a `.toolrc` file and every
    file under a `.tool` folder. A pattern with folders matches from the top of the
    repository: `.config/rules.md` matches only that path.
    """
    parts = path.split("/")
    for pattern in patterns:
        if len(pattern) == 1:
            if any(fnmatchcase(part, pattern[0]) for part in parts):
                return True
        elif len(parts) >= len(pattern) and all(
            fnmatchcase(part, glob) for part, glob in zip(parts, pattern, strict=False)
        ):
            return True
    return False


def _generated_paths(
    clone_dir: Path, end_sha: str, paths: Sequence[str], settings: Mapping[str, Any]
) -> set[str]:
    """Paths the repository itself marks as generated in its `.gitattributes` at END.

    Header markers (such as `@generated`) need the file content and are applied where
    files are read; here only the markers that are git attribute names are used.
    """
    markers = [
        m
        for m in settings["repository"]["cleaning"].get("generated_markers") or []
        if _ATTRIBUTE_NAME.match(m)
    ]
    found = git.check_attr(clone_dir, end_sha, markers, paths)
    return {
        path for path, values in found.items() if any(v in _SET_VALUES for v in values.values())
    }


# --- Writing -----------------------------------------------------------------------------

_COLUMNS: dict[str, list[tuple[str, str]]] = {
    "commits": [
        ("repo", "VARCHAR"),
        ("sha", "VARCHAR"),
        ("parents", "VARCHAR[]"),
        ("committer_date", "TIMESTAMP"),
        ("author_date", "TIMESTAMP"),
        ("author_key", "VARCHAR"),
        ("files_changed", "INTEGER"),
        ("lines_added", "BIGINT"),
        ("lines_deleted", "BIGINT"),
        ("is_bot", "BOOLEAN"),
        ("is_noise", "BOOLEAN"),
        ("restructuring_label", "VARCHAR"),
        ("ai_label", "VARCHAR"),
        ("ai_strength", "VARCHAR"),
        ("ai_evidence", "VARCHAR"),
        ("pr_number", "INTEGER"),
    ],
    "file_changes": [
        ("repo", "VARCHAR"),
        ("sha", "VARCHAR"),
        ("path", "VARCHAR"),
        ("status", "VARCHAR"),
        ("old_path", "VARCHAR"),
        ("canonical_path", "VARCHAR"),
        ("added", "BIGINT"),
        ("deleted", "BIGINT"),
    ],
    "path_map": [
        ("repo", "VARCHAR"),
        ("historical_path", "VARCHAR"),
        ("canonical_path", "VARCHAR"),
    ],
    "structural_events": [
        ("repo", "VARCHAR"),
        ("sha", "VARCHAR"),
        ("event_date", "DATE"),
        ("files", "INTEGER"),
        ("renames", "INTEGER"),
        ("label", "VARCHAR"),
        ("subject", "VARCHAR"),
    ],
    "ai_events": [
        ("repo", "VARCHAR"),
        ("subject_kind", "VARCHAR"),
        ("subject_id", "VARCHAR"),
        ("sha", "VARCHAR"),
        ("event", "VARCHAR"),
        ("tool", "VARCHAR"),
        ("strength", "VARCHAR"),
        ("event_date", "DATE"),
    ],
    "monthly_metrics": [
        ("repo", "VARCHAR"),
        ("month", "DATE"),
        ("changes", "INTEGER"),
        ("bot_share", "DOUBLE"),
        ("median_size", "DOUBLE"),
        ("p90_size", "DOUBLE"),
        ("test_lines", "BIGINT"),
        ("production_lines", "BIGINT"),
        ("ai_share", "DOUBLE"),
    ],
}


def _insert(con: duckdb.DuckDBPyConnection, table: str, rows: list[tuple]) -> None:
    """Insert rows (already sorted) column by column: one statement per table."""
    if not rows:
        return
    columns = _COLUMNS[table]
    values = [list(column) for column in zip(*rows, strict=True)]
    names = ", ".join(name for name, _ in columns)
    select = ", ".join(f"unnest(${i}::{kind}[])" for i, (_, kind) in enumerate(columns, 1))
    con.execute(f'INSERT INTO "{table}" ({names}) SELECT {select}', values)


def _quantile(sorted_values: Sequence[int], q: float) -> float | None:
    """Linear interpolation between closest ranks (the same as DuckDB's quantile_cont),
    rounded to 6 decimals so floating-point residue does not show."""
    if not sorted_values:
        return None
    position = (len(sorted_values) - 1) * q
    low = math.floor(position)
    high = min(low + 1, len(sorted_values) - 1)
    fraction = position - low
    value = sorted_values[low] + (sorted_values[high] - sorted_values[low]) * fraction
    return round(float(value), 6)


def _month(when: datetime) -> date:
    return date(when.year, when.month, 1)


def _months(first: date, last: date) -> Iterator[date]:
    year, month = first.year, first.month
    while (year, month) <= (last.year, last.month):
        yield date(year, month, 1)
        year, month = (year + 1, 1) if month == 12 else (year, month + 1)


@dataclass
class _MonthTotals:
    sizes: list[int] = field(default_factory=list)
    bots: int = 0
    strong: int = 0
    test_lines: int = 0
    production_lines: int = 0


def _monthly_rows(repo: str, totals: dict[date, _MonthTotals]) -> list[tuple]:
    """One row per month from the first to the last month with a change, gaps included.

    Sizes are added plus deleted lines per change. `test_lines` and `production_lines`
    are lines added to files of that path class. `ai_share` is the share of changes with
    a strong AI marker. Every change counts, whatever its flags.
    """
    if not totals:
        return []
    rows = []
    for month in _months(min(totals), max(totals)):
        t = totals.get(month, _MonthTotals())
        n = len(t.sizes)
        sizes = sorted(t.sizes)
        rows.append(
            (
                repo,
                month,
                n,
                t.bots / n if n else None,
                _quantile(sizes, 0.5),
                _quantile(sizes, 0.9),
                t.test_lines,
                t.production_lines,
                t.strong / n if n else None,
            )
        )
    return rows


# --- The pass ----------------------------------------------------------------------------


def mine(
    con: duckdb.DuckDBPyConnection,
    clone_dir: Path,
    repo: str,
    end_sha: str,
    settings: Mapping[str, Any],
) -> HistorySummary:
    """Run the history pass for one repo and write its rows in the six history tables.

    `repo` is the key written in every row. `settings` is `core.settings.load()`. Any rows
    already stored for `repo` in these tables are replaced, in one transaction.
    """
    git.require_sha(end_sha)
    if not git.has_commit(clone_dir, end_sha):
        raise CodeXrayError(f"commit {end_sha} is not in the clone at {clone_dir}")

    repo_settings = settings["repository"]
    cleaning = repo_settings["cleaning"]
    history_settings = repo_settings.get("history") or {}
    rules = settings.get("labels") or labels.load_rules()
    pr_patterns = history_settings.get("pr_number_patterns") or []
    unmatched_label = history_settings.get("unmatched_structural_label", "unlabelled")
    instruction_patterns = _instruction_patterns(settings)

    total, merges = merge_counts(clone_dir, end_sha)
    merge_heavy = is_merge_heavy(total, merges, settings)
    args = [*log_args(settings, merge_heavy), LOG_FORMAT]
    config = log_config(settings, end_sha)
    stream = git.log(clone_dir, end_sha, args, config=config)

    walk = PathWalk()
    commit_rows: list[tuple] = []
    change_rows: list[tuple] = []
    structural_rows: list[tuple] = []
    attributed_rows: list[tuple] = []
    instruction_files: dict[str, tuple[str, date]] = {}
    per_commit: list[tuple[Commit, list[Change], bool, str | None]] = []
    duplicates = 0

    for index, commit in enumerate(parse_log(stream)):
        if index == 0 and commit.sha != end_sha:
            raise CodeXrayError(f"git log started at {commit.sha}, expected {end_sha}")
        changes = list(commit.changes.values())
        walk.step(changes)
        duplicates += commit.duplicate_paths

        added = sum(c.added or 0 for c in changes)
        deleted = sum(c.deleted or 0 for c in changes)
        bot = labels.is_bot(
            commit.author_name, commit.author_email, cleaning["bot_author_patterns"]
        )
        noise = labels.is_noise(len(changes), added + deleted, cleaning["noise"])
        restructuring = labels.restructuring_label(
            commit.subject, noise, cleaning["restructuring_subject_patterns"]
        )
        ai = labels.ai_label(
            author_name=commit.author_name,
            author_email=commit.author_email,
            committer_name=commit.committer_name,
            committer_email=commit.committer_email,
            message=commit.message,
            bot=bot,
            markers=rules,
        )
        when = commit.committer_date
        commit_rows.append(
            (
                repo,
                commit.sha,
                commit.parents,
                when,
                commit.author_date,
                labels.author_key(
                    commit.author_name, commit.author_email, rules["identity"]["noreply_patterns"]
                ),
                len(changes),
                added,
                deleted,
                bot,
                noise,
                restructuring,
                ai.label,
                ai.strength,
                ai.evidence,
                _pr_number(commit.subject, pr_patterns),
            )
        )
        for c in changes:
            change_rows.append(
                (repo, commit.sha, c.path, c.status, c.old_path, c.canonical, c.added, c.deleted)
            )
            if c.status in ("A", "R", "C") and is_instruction_file(c.path, instruction_patterns):
                instruction_files[c.path] = (commit.sha, when.date())  # oldest one wins
        if noise:
            renames = sum(1 for c in changes if c.status == "R")
            label = restructuring or unmatched_label
            structural_rows.append(
                (repo, commit.sha, when.date(), len(changes), renames, label, commit.subject)
            )
        if ai.label == "ai_attributed":
            attributed_rows.append(
                (repo, "commit", commit.sha, commit.sha, ATTRIBUTED_EVENT, ai.tool, ai.strength,
                 when.date())
            )  # fmt: skip
        per_commit.append((commit, changes, bot, ai.strength))
        commit.message = ""  # the message is not needed again

    if not commit_rows:
        raise CodeXrayError(f"git log returned no commits for {end_sha}")
    end_date = commit_rows[0][3]

    # Path classes for the monthly test and production lines.
    paths = sorted({c.path for _, changes, _, _ in per_commit for c in changes})
    generated = _generated_paths(clone_dir, end_sha, paths, settings)
    classes = {
        p: labels.classify_path(p, rules["path_classes"], p in generated).path_class for p in paths
    }
    totals: dict[date, _MonthTotals] = {}
    for commit, changes, bot, strength in per_commit:
        t = totals.setdefault(_month(commit.committer_date), _MonthTotals())
        t.sizes.append(sum((c.added or 0) + (c.deleted or 0) for c in changes))
        t.bots += bot
        t.strong += strength == "strong"
        for c in changes:
            if classes[c.path] == "test":
                t.test_lines += c.added or 0
            elif classes[c.path] == "production":
                t.production_lines += c.added or 0
    del per_commit

    # Instruction files inside third-party code kept in the repository do not count.
    file_event_rows = [
        (repo, "file", path, sha, INSTRUCTION_FILE_EVENT, None, None, when)
        for path, (sha, when) in instruction_files.items()
        if classes[path] != "vendored"
    ]
    rows = {
        "commits": sorted(commit_rows, key=lambda r: r[1]),
        "file_changes": sorted(change_rows, key=lambda r: (r[1], r[2])),
        "path_map": [(repo, p, c) for p, c in sorted(walk.first.items())],
        "structural_events": sorted(structural_rows, key=lambda r: r[1]),
        "ai_events": sorted(attributed_rows + file_event_rows, key=lambda r: (r[1], r[2], r[4])),
        "monthly_metrics": _monthly_rows(repo, totals),
    }

    con.execute("BEGIN TRANSACTION")
    try:
        for table in TABLES:
            con.execute(f'DELETE FROM "{table}" WHERE repo = ?', [repo])
            _insert(con, table, rows[table])
        con.execute("COMMIT")
    except BaseException:
        con.execute("ROLLBACK")
        raise

    warnings = sorted({line.strip() for line in stream.stderr.splitlines() if line.strip()})
    return HistorySummary(
        repo=repo,
        end_sha=end_sha,
        end_committer_date=end_date,
        merge_heavy=merge_heavy,
        first_parent_commits=total,
        first_parent_merges=merges,
        log_command=[*git.config_args(git.PINNED_CONFIG), *config, "log", *args, end_sha],
        rows={table: len(rows[table]) for table in TABLES},
        unresolved_renames=walk.unresolved,
        duplicate_paths=duplicates,
        git_warnings=warnings,
        adoption=adoption(con, repo, settings),
    )


# --- Reading back ------------------------------------------------------------------------


def adoption(con: duckdb.DuckDBPyConnection, repo: str, settings: Mapping[str, Any]) -> Adoption:
    """The detected adoption date (spec.md §5.4), computed from the stored tables.

    The earlier of: the first mainline commit adding an agent instruction file, and the
    first day of the first month with at least `adoption_min_strong_changes_per_month`
    strong-attributed changes. Review-bot settings files are not instruction files.
    """
    evidence = settings["repository"]["ai_evidence"]
    minimum = int(evidence["adoption_min_strong_changes_per_month"])
    first_file = con.execute(
        "SELECT event_date, sha, subject_id FROM ai_events "
        "WHERE repo = ? AND subject_kind = 'file' AND event = ? "
        "ORDER BY event_date, subject_id LIMIT 1",
        [repo, INSTRUCTION_FILE_EVENT],
    ).fetchone()
    first_month = con.execute(
        "SELECT CAST(date_trunc('month', committer_date) AS DATE) AS month FROM commits "
        "WHERE repo = ? AND ai_label = 'ai_attributed' AND ai_strength = 'strong' "
        "GROUP BY month HAVING count(*) >= ? ORDER BY month LIMIT 1",
        [repo, minimum],
    ).fetchone()

    candidates = []
    if first_file is not None:
        candidates.append((first_file[0], "instruction_file"))
    if first_month is not None:
        candidates.append((first_month[0], "strong_changes"))
    detected = min(candidates) if candidates else None
    return Adoption(
        sponsor_date=date.fromisoformat(str(evidence["sponsor_date"])),
        detected_date=detected[0] if detected else None,
        detected_by=detected[1] if detected else None,
        instruction_file_date=first_file[0] if first_file else None,
        instruction_file_sha=first_file[1] if first_file else None,
        instruction_file_path=first_file[2] if first_file else None,
        strong_changes_month=first_month[0] if first_month else None,
        strong_changes_min_per_month=minimum,
    )


def ignore_revs(con: duckdb.DuckDBPyConnection, repo: str) -> list[str]:
    """Commits labelled as planned restructuring, sorted, for an ignore-revs file (§5.3)."""
    rows = con.execute(
        "SELECT sha FROM commits WHERE repo = ? AND restructuring_label IS NOT NULL ORDER BY sha",
        [repo],
    ).fetchall()
    return [row[0] for row in rows]
