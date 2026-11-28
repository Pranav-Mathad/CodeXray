"""The neutral linker: which file uses which, per snapshot (spec.md §6.3, §6.5).

Two rules, applied in order, over the files of one snapshot. Nothing here knows a
language: how an import statement's text is cut into paths is pattern data in
`settings["parse"]["linking"]["import_text"]`, and the files are matched by their paths.

Which files take part
- Sources: every file of the snapshot whose content was read by a grammar
  (`blobs_read.grammar` set), in every path class. Tests, generated and vendored files
  are linked too; later stages choose by `snapshot_files.path_class`.
- Targets of rule 1: every file of the snapshot. A file read by a grammar can be named
  without its extension; any other file (a style sheet, a template, a data file) only by
  its full name, as a quoted path does. Targets of rule 2 are files read by a grammar.

Rule 1, import by path ending (`import-path`, or `relative`)
- Each import statement is cut into paths (`ImportCutter`). One statement can name
  several paths (a braced group, a member list, several quoted paths); each is linked on
  its own and the link's line is the line of that path inside the statement.
- A path that is relative (a quoted path starting with a dot, or an unquoted path with
  leading dots) is resolved from the importing file's folder and must name an existing
  file, or a folder through its index file. Rule value `relative`.
- Any other path is matched by path ending: the candidates are the files whose path,
  without extension, ends with at least `min_matching_segments` of the path's segments.
  A path shorter than that ("all of them") matches only a file it names completely from
  the repository root: a single name is too common to be matched anywhere else, and a
  file next to the importing file with that name is not what the import means in every
  language. A folder index file stands for its folder. If nothing matches, trailing
  segments are dropped one at a time, up to `max_trailing_segments_dropped`, never for
  a quoted path. Rule value `import-path`.
- Ties. Candidates are ranked by: the longest run of matching segments, then a file of
  the importing file's language, then the longest folder path shared with the importing
  file. The first candidate wins when it is ahead of the second on those three, or when
  the import matched all its segments; in that last case a remaining tie goes to the
  file closest to the repository root (fewest folders: a bare path is resolved from a
  source root), then to the smaller path in byte order. Otherwise the path is ambiguous
  and makes no link.
- An import that resolves to the importing file itself makes no link row.
- `name` is the last segment of an unquoted path as written (the class or member
  imported), or the quoted path as written.

Rule 2, same-folder names (`same-folder`)
- A name used in a file (`names_used`) and defined in another file of the same folder
  (`definitions`, including top-level functions in files without classes) is a link,
  unless the file defines that name itself, as a definition or as one of its own
  functions or methods (declaring a method `load` is not a use of a neighbour's
  function `load`), or unless the file imports that name from a known place: it is the
  last segment of one of its unquoted relative or multi-segment import paths (not
  renamed by an alias), or it is first used on the lines of one of its quoted imports,
  and that path resolved to a project file or matches a declared dependency or the
  language's own library. Then the name comes from there. An import whose place is
  unknown does not stop rule 2 (the folder may hold what it names, as after a file was
  renamed). A one-segment import (a name, not a place) does not stop rule 2, and neither
  does an
  aliased one: an alias usually exists because the folder has a name of its own that
  the file uses, but with only a name's first line stored, a file that names the
  original only in its aliased import is linked too. One row per (file, target, name),
  at the first line the name is used. File pairs already linked by rule 1 get no rule 2
  rows.
- The rejected third rule ("a name defined in exactly one file anywhere") is not used.

What a link row does not record: whether an imported name is used in code or only in
comments. Names inside comments are not read (`names_used` holds code names and their
first line only), so the comment-only case cannot be told apart from stored facts.

Output is sorted and has no clock time, so a second run writes identical rows.
"""

from __future__ import annotations

import os
import re
from collections import defaultdict
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any

import duckdb

RULE_IMPORT = "import-path"
RULE_RELATIVE = "relative"
RULE_FOLDER = "same-folder"
RULES = (RULE_IMPORT, RULE_RELATIVE, RULE_FOLDER)

LINK_COLUMNS: list[tuple[str, str]] = [
    ("repo", "VARCHAR"),
    ("snapshot_sha", "VARCHAR"),
    ("src_path", "VARCHAR"),
    ("dst_path", "VARCHAR"),
    ("rule", "VARCHAR"),
    ("line", "INTEGER"),
    ("name", "VARCHAR"),
]


# --- Cutting an import statement into paths ----------------------------------------------


@dataclass(frozen=True)
class ImportPath:
    """One path named by an import statement."""

    offset: int  # where it starts in the statement text
    segments: tuple[str, ...]
    text: str  # the quoted path as written, or the segments joined by "."
    quoted: bool
    relative: bool  # resolved from the importing file's folder
    up: int  # relative only: folders to go up from the importing file's folder
    aliased: bool = False  # an alias follows it: the file binds another name to it


class ImportCutter:
    """Cuts import statement text into paths, by the patterns in `import_text`.

    Results are cached by statement text: the same statement is cut once per run.
    """

    def __init__(self, import_text: Mapping[str, Any]) -> None:
        self.strip = [re.compile(p, re.DOTALL) for p in import_text.get("strip") or []]
        self.alias = _optional(import_text.get("alias"), re.DOTALL)
        self._alias_starts: set[int] = set()
        self.quoted = re.compile(import_text["quoted_path"])
        self.quoted_separator = str(import_text["quoted_separator"])
        self.relative_quoted = re.compile(import_text["relative_quoted"])
        prefix = import_text.get("quoted_relative_prefix")
        self.relative_prefix = re.compile(prefix) if prefix else None
        self.member_list = _optional(import_text.get("member_list"), re.DOTALL)
        self.group = _optional(import_text.get("group"), re.DOTALL)
        self.member_separator = str(import_text.get("member_separator") or ",")
        self.leading_keywords = _optional(import_text.get("leading_keywords"))
        self.path_token = re.compile(import_text["path_token"])
        self.separator = re.compile(import_text["separator"])
        self.leading_dots = re.compile(import_text["leading_dots"])
        self.wildcard = str(import_text.get("wildcard") or "")
        self._cache: dict[str, tuple[ImportPath, ...]] = {}

    def cut(self, statement: str) -> tuple[ImportPath, ...]:
        found = self._cache.get(statement)
        if found is None:
            found = self._cut(statement)
            self._cache[statement] = found
        return found

    def _blank(self, text: str) -> str:
        for pattern in self.strip:
            text = pattern.sub(lambda m: re.sub(r"[^\n]", " ", m.group()), text)
        return text

    def _cut(self, statement: str) -> tuple[ImportPath, ...]:
        text = self._blank(statement)
        self._alias_starts = set()
        if self.alias is not None:
            self._alias_starts = {m.start() for m in self.alias.finditer(text)}
            text = self.alias.sub(lambda m: re.sub(r"[^\n]", " ", m.group()), text)
        quoted = list(self.quoted.finditer(text))
        if quoted:
            return tuple(self._quoted(text, m) for m in quoted if m.group(1).strip())
        if self.member_list is not None:
            m = self.member_list.search(text)
            if m is not None:
                return self._members(m)
        if self.group is not None:
            groups = list(self.group.finditer(text))
            if groups:
                out: list[ImportPath] = []
                for m in groups:
                    out += self._members(m)
                return tuple(out)
        start = 0
        if self.leading_keywords is not None:
            m = self.leading_keywords.match(text)
            if m is not None:
                start = m.end()
        out = []
        for m in self.path_token.finditer(text, start):
            path = self._unquoted(m.group(), m.start())
            if path is not None:
                out.append(path)
        return tuple(out)

    def _quoted(self, text: str, m: re.Match[str]) -> ImportPath:
        raw = m.group(1)
        before = text[: m.start()]
        by_prefix = self.relative_prefix is not None and self.relative_prefix.search(before)
        relative = bool(self.relative_quoted.match(raw)) or bool(by_prefix)
        parts = [s for s in raw.split(self.quoted_separator)]
        if relative:
            segments = tuple(s for s in parts if s and s != ".")
        else:
            segments = tuple(s for s in parts if s and s not in (".", ".."))
        return ImportPath(m.start(1), segments, raw, True, relative, 0)

    def _split(self, text: str) -> tuple[int, list[str]]:
        dots = self.leading_dots.match(text)
        count = len(dots.group()) if dots else 0
        rest = text[dots.end() :] if dots else text
        segments = [s for s in self.separator.split(rest) if s and s != self.wildcard]
        return count, segments

    def _unquoted(self, token: str, offset: int) -> ImportPath | None:
        dots, segments = self._split(token)
        if not segments:
            return None
        aliased = offset + len(token) in self._alias_starts
        return ImportPath(
            offset,
            tuple(segments),
            ".".join(segments),
            False,
            dots > 0,
            max(dots - 1, 0),
            aliased,
        )

    def _members(self, m: re.Match[str]) -> tuple[ImportPath, ...]:
        base_text = m.group("path")
        dots, base = self._split(base_text.strip())
        members_text = m.group("members")
        members_start = m.start("members")
        out: list[ImportPath] = []
        pos = 0
        for piece in members_text.split(self.member_separator):
            token = self.path_token.search(piece)
            offset = members_start + pos + (token.start() if token else 0)
            pos += len(piece) + len(self.member_separator)
            if token is None and not (self.wildcard and self.wildcard in piece):
                continue  # an empty piece (a trailing separator)
            extra = self._split(token.group())[1] if token else []
            segments = tuple(base + extra)
            if not segments:
                continue
            end = offset + len(token.group()) if token else -1
            out.append(
                ImportPath(
                    offset if extra else m.start("path"),
                    segments,
                    ".".join(segments),
                    False,
                    dots > 0,
                    max(dots - 1, 0),
                    end in self._alias_starts,
                )
            )
        if not out and base:
            out.append(
                ImportPath(
                    m.start("path"), tuple(base), ".".join(base), False, dots > 0, max(dots - 1, 0)
                )
            )
        return tuple(dict.fromkeys(out))


def _optional(pattern: str | None, flags: int = 0) -> re.Pattern[str] | None:
    return re.compile(pattern, flags) if pattern else None


# --- The files of one snapshot ------------------------------------------------------------


@dataclass(frozen=True)
class SnapshotFile:
    path: str
    language: str | None
    path_class: str
    read: bool  # read by a grammar
    has_problems: bool


def _stem(name: str) -> str:
    return os.path.splitext(name)[0]


@dataclass
class SnapshotIndex:
    """The paths of one snapshot, indexed for rule 1."""

    files: dict[str, SnapshotFile]
    folder_index_names: frozenset[str]
    # last segment -> [(segments, path)]: grammar files without extension, folder index
    # files as their folder, and every file by its full name.
    by_last: dict[str, list[tuple[tuple[str, ...], str]]] = field(default_factory=dict)
    # path without extension, or folder of an index file -> paths
    by_stem: dict[str, list[str]] = field(default_factory=dict)

    @classmethod
    def build(
        cls, files: Iterable[SnapshotFile], folder_index_names: Iterable[str]
    ) -> SnapshotIndex:
        index = cls({f.path: f for f in files}, frozenset(folder_index_names))
        by_last: dict[str, list[tuple[tuple[str, ...], str]]] = defaultdict(list)
        by_stem: dict[str, list[str]] = defaultdict(list)
        for path in sorted(index.files):
            entry = index.files[path]
            segments = tuple(path.split("/"))
            by_last[segments[-1]].append((segments, path))
            if not entry.read:
                continue
            stem = segments[:-1] + (_stem(segments[-1]),)
            if stem != segments:
                by_last[stem[-1]].append((stem, path))
            by_stem["/".join(stem)].append(path)
            if stem[-1] in index.folder_index_names and len(stem) > 1:
                by_last[stem[-2]].append((stem[:-1], path))
                by_stem["/".join(stem[:-1])].append(path)
        index.by_last = dict(by_last)
        index.by_stem = dict(by_stem)
        return index


# --- Rule 1 ---------------------------------------------------------------------------------

LINKED = "linked"
SELF = "self"
AMBIGUOUS = "ambiguous"
NO_MATCH = "none"


@dataclass(frozen=True)
class Resolution:
    status: str  # linked | self | ambiguous | none
    dst: str | None = None
    rule: str | None = None


_NONE = Resolution(NO_MATCH)


class Rule1:
    """Resolves import paths against one snapshot's files."""

    def __init__(self, index: SnapshotIndex, linking: Mapping[str, Any]) -> None:
        self.index = index
        self.min_segments = int(linking["min_matching_segments"])
        self.max_dropped = int(linking["max_trailing_segments_dropped"])
        self._candidates: dict[tuple[str, ...], list[tuple[int, tuple[str, ...], str]]] = {}

    # Candidates depend on the path only; the importing file only ranks them.
    def candidates(self, segments: tuple[str, ...]) -> list[tuple[int, tuple[str, ...], str]]:
        found = self._candidates.get(segments)
        if found is not None:
            return found
        variants = [segments]
        stem = _stem(segments[-1])
        if stem and stem != segments[-1]:
            variants.append(segments[:-1] + (stem,))
        best: dict[str, tuple[int, tuple[str, ...]]] = {}
        for variant in variants:
            n = len(variant)
            for file_segments, path in self.index.by_last.get(variant[-1], ()):
                k = 1
                limit = min(n, len(file_segments))
                while k < limit and variant[-1 - k] == file_segments[-1 - k]:
                    k += 1
                if k >= self.min_segments or k == n:
                    if path not in best or k > best[path][0]:
                        best[path] = (k, file_segments)
        found = [(k, fs, path) for path, (k, fs) in best.items()]
        self._candidates[segments] = found
        return found

    def resolve(self, path: ImportPath, src: SnapshotFile) -> Resolution:
        if path.relative:
            return self._relative(path, src)
        segments = path.segments
        drops = 0 if path.quoted else self.max_dropped
        src_folder = tuple(src.path.split("/")[:-1])
        for drop in range(drops + 1):
            if len(segments) - drop < 1:
                break
            variant = segments[: len(segments) - drop]
            found = [
                (k, fs, p)
                for k, fs, p in self.candidates(variant)
                if k >= self.min_segments or len(fs) == k
            ]
            if not found:
                continue
            ranked = sorted(
                (
                    (
                        -k,
                        -int(self.index.files[p].language == src.language),
                        -_shared(src_folder, fs[:-1]),
                        len(fs),
                        p,
                    )
                    for k, fs, p in found
                ),
            )
            top = ranked[0]
            if len(ranked) == 1 or top[:3] < ranked[1][:3] or -top[0] == len(variant):
                return self._done(top[4], src, RULE_IMPORT)
            return Resolution(AMBIGUOUS)
        return _NONE

    def _relative(self, path: ImportPath, src: SnapshotFile) -> Resolution:
        folder = src.path.split("/")[:-1]
        if path.up > len(folder):
            return _NONE
        base = folder[: len(folder) - path.up]
        if path.quoted:
            joined = os.path.normpath("/".join([*base, *path.segments]) or ".")
            if joined.startswith("..") or joined.startswith("/"):
                return _NONE
            joined = "" if joined == "." else joined
            target = self._file(joined, src) if joined else None
            return self._done(target, src, RULE_RELATIVE) if target else _NONE
        segments = list(path.segments)
        for drop in range(self.max_dropped + 1):
            if drop > len(segments):
                break
            joined = "/".join([*base, *segments[: len(segments) - drop]])
            target = self._file(joined, src, exact=False)
            if target:
                return self._done(target, src, RULE_RELATIVE)
        return _NONE

    def _file(self, joined: str, src: SnapshotFile, *, exact: bool = True) -> str | None:
        """The file a resolved relative path names: the path itself, else the file of
        that path without its extension (or the folder's index file)."""
        files = self.index.files
        if exact and joined in files:
            return joined
        options = list(self.index.by_stem.get(joined, ()))
        without, extension = os.path.splitext(joined)
        if not options and exact and extension:
            options = list(self.index.by_stem.get(without, ()))
        if not options:
            return None
        options.sort(key=lambda p: (files[p].language != src.language, p))
        return options[0]

    def _done(self, target: str | None, src: SnapshotFile, rule: str) -> Resolution:
        if target is None:
            return _NONE
        if target == src.path:
            return Resolution(SELF, target, rule)
        return Resolution(LINKED, target, rule)


def _shared(a: tuple[str, ...], b: tuple[str, ...]) -> int:
    n = 0
    for x, y in zip(a, b, strict=False):
        if x != y:
            break
        n += 1
    return n


# --- One snapshot ------------------------------------------------------------------------


@dataclass(frozen=True)
class ImportOutcome:
    """One import statement of one file, for the coverage record."""

    path: str
    language: str | None
    line: int
    end_line: int
    paths: tuple[ImportPath, ...]
    statuses: tuple[str, ...]  # one per path: linked | self | ambiguous | none


@dataclass
class SnapshotLinks:
    snapshot_sha: str
    files: dict[str, SnapshotFile]
    rows: list[tuple[str, str, str, int, str | None]]  # src, dst, rule, line, name; sorted
    imports: list[ImportOutcome]


def snapshot_files(
    con: duckdb.DuckDBPyConnection, repo: str, snapshot_sha: str
) -> dict[str, SnapshotFile]:
    rows = con.execute(
        "SELECT f.path, f.language, f.path_class, coalesce(b.grammar IS NOT NULL, false), "
        "EXISTS (SELECT 1 FROM read_problems p WHERE p.blob_sha = f.blob_sha) "
        "FROM snapshot_files f LEFT JOIN blobs_read b ON b.blob_sha = f.blob_sha "
        "WHERE f.repo = ? AND f.snapshot_sha = ? ORDER BY f.path",
        [repo, snapshot_sha],
    ).fetchall()
    return {r[0]: SnapshotFile(r[0], r[1], r[2], bool(r[3]), bool(r[4])) for r in rows}


_SAME_FOLDER = """
WITH f AS (
    SELECT s.path, s.blob_sha, regexp_replace(s.path, '/?[^/]*$', '') AS folder
    FROM snapshot_files s JOIN blobs_read b ON b.blob_sha = s.blob_sha
    WHERE s.repo = ? AND s.snapshot_sha = ? AND b.grammar IS NOT NULL
),
d AS (
    SELECT DISTINCT f.folder, f.path, x.name
    FROM f JOIN definitions x ON x.blob_sha = f.blob_sha
)
SELECT u.path, d.path, n.name, n.first_line
FROM f u
JOIN names_used n ON n.blob_sha = u.blob_sha
JOIN d ON d.folder = u.folder AND d.name = n.name AND d.path <> u.path
WHERE NOT EXISTS (SELECT 1 FROM d own WHERE own.path = u.path AND own.name = n.name)
  AND NOT EXISTS (SELECT 1 FROM functions fn WHERE fn.blob_sha = u.blob_sha AND fn.name = n.name)
"""


def link_snapshot(
    con: duckdb.DuckDBPyConnection,
    repo: str,
    snapshot_sha: str,
    linking: Mapping[str, Any],
    cutter: ImportCutter,
    known_outside: Callable[[str | None, ImportPath], bool] | None = None,
) -> SnapshotLinks:
    """The links of one snapshot by rules 1 and 2, and every import's outcome.

    `known_outside(language, path)` says whether an import path that matches no project
    file has a known place outside the project (a declared dependency, the language's
    own library). It only decides when rule 2 is skipped; it adds no link.
    """
    files = snapshot_files(con, repo, snapshot_sha)
    index = SnapshotIndex.build(files.values(), linking["folder_index_names"])
    rule1 = Rule1(index, linking)

    rows: set[tuple[str, str, str, int, str | None]] = set()
    outcomes: list[ImportOutcome] = []
    cursor = con.execute(
        "SELECT f.path, i.line, i.statement FROM snapshot_files f "
        "JOIN imports i ON i.blob_sha = f.blob_sha "
        "WHERE f.repo = ? AND f.snapshot_sha = ? ORDER BY f.path, i.line, i.statement",
        [repo, snapshot_sha],
    )
    while batch := cursor.fetchmany(50_000):
        for src_path, line, statement in batch:
            src = files[src_path]
            paths = cutter.cut(statement)
            statuses = []
            for path in paths:
                result = rule1.resolve(path, src)
                statuses.append(result.status)
                if result.status == LINKED and result.dst is not None and result.rule:
                    name = path.text if path.quoted else path.segments[-1]
                    at = line + statement.count("\n", 0, path.offset)
                    rows.add((src_path, result.dst, result.rule, at, name))
            outcomes.append(
                ImportOutcome(
                    src_path,
                    src.language,
                    line,
                    line + statement.count("\n"),
                    paths,
                    tuple(statuses),
                )
            )

    # Names a file imports from a known place: the last segment of an unquoted path that
    # is relative or has several segments (unless the import gives it an alias), and any
    # name first used on the lines of a statement with a quoted path, when that path
    # resolved to a project file or has a known place outside the project. Such a name
    # comes from that place, not from the folder. A path whose place is unknown does not
    # stop rule 2: the folder may hold what it names.
    imported: dict[str, set[str]] = defaultdict(set)
    quoted_lines: dict[str, set[int]] = defaultdict(set)
    for outcome in outcomes:
        for p, status in zip(outcome.paths, outcome.statuses, strict=True):
            known = status in (LINKED, SELF) or (
                known_outside is not None and known_outside(outcome.language, p)
            )
            if not known:
                continue
            if p.quoted:
                quoted_lines[outcome.path].update(range(outcome.line, outcome.end_line + 1))
            elif (p.relative or len(p.segments) > 1) and not p.aliased:
                imported[outcome.path].add(p.segments[-1])
    linked_pairs = {(r[0], r[1]) for r in rows}
    for src_path, dst_path, name, first_line in con.execute(
        _SAME_FOLDER, [repo, snapshot_sha]
    ).fetchall():
        if name in imported.get(src_path, ()) or first_line in quoted_lines.get(src_path, ()):
            continue
        if (src_path, dst_path) not in linked_pairs:
            rows.add((src_path, dst_path, RULE_FOLDER, first_line, name))

    ordered = sorted(rows, key=lambda r: (r[0], r[1], r[2], r[3], r[4] or ""))
    return SnapshotLinks(snapshot_sha, files, ordered, outcomes)


def snapshot_shas(con: duckdb.DuckDBPyConnection, repo: str) -> list[str]:
    """Every distinct snapshot commit of `repo`, oldest date first."""
    rows = con.execute(
        "SELECT snapshot_sha, min(snapshot_date) FROM snapshots WHERE repo = ? "
        "GROUP BY snapshot_sha ORDER BY 2, 1",
        [repo],
    ).fetchall()
    return [r[0] for r in rows]


def insert_links(
    con: duckdb.DuckDBPyConnection,
    repo: str,
    snapshot_sha: str,
    rows: list[tuple[str, str, str, int, str | None]],
) -> None:
    """Append one snapshot's sorted rows to `links`."""
    if not rows:
        return
    columns = list(zip(*rows, strict=True))
    n = len(rows)
    values = [[repo] * n, [snapshot_sha] * n, *[list(c) for c in columns]]
    names = ", ".join(name for name, _ in LINK_COLUMNS)
    select = ", ".join(f"unnest(${i}::{kind}[])" for i, (_, kind) in enumerate(LINK_COLUMNS, 1))
    con.execute(f"INSERT INTO links ({names}) SELECT {select}", values)
