"""The coverage record and the silent-miss check (spec.md §6.6), per snapshot and language.

One `parse_coverage` row per snapshot and language (the language Stage 1 gave the file by
its extension). Files without a grammar have no language and no row; they are counted in
the manifest instead.

- files_read          files of the language whose content a grammar read.
- files_with_unread   of those, files with at least one `read_problems` range.
- imports_total       import statements in those files (one `imports` row each).

Every import statement lands in exactly one of four counts, checked in this order:

- imports_linked      a link proves it: one of its paths resolved to a project file
                      (itself included), or a link row from the same file has its line
                      inside the statement, or a link row from the same file carries the
                      name of a one-segment path of the statement (a name, not a path,
                      that rule 2 linked).
- imports_outside     one of its paths matches a dependency declared in a dependency
                      manifest of the snapshot, for the importing file's language.
- imports_platform    one of its paths matches the language's own library
                      (`linking.platform_imports`). Counted apart: such an import is
                      neither in the project nor declared, and folding it into either
                      count would hide something.
- imports_unexplained none of the above: the silent-miss count. This includes paths that
                      matched several project files equally well (ambiguous) and
                      statements with no readable path (a computed path, §6.7); both are
                      also counted in the manifest.

Dependency manifests are the files named in `settings["parse"]["dependency_manifests"]`
at that snapshot's commit, at any depth. How a name is read out of each and how it is
compared with an import path is pattern data in that setting. A dependency that is one of
the project's own packages is left out, so the project's own unresolved imports are never
explained away. A manifest that cannot be read (invalid JSON) is skipped and counted.
"""

from __future__ import annotations

import fnmatch
import json
import re
from collections import Counter, defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import duckdb

from codexray.parse.linker import AMBIGUOUS, LINKED, SELF, ImportPath, SnapshotLinks
from codexray.repository import git

COVERAGE_COLUMNS = (
    "repo",
    "snapshot_sha",
    "language",
    "files_read",
    "files_with_unread",
    "imports_total",
    "imports_linked",
    "imports_outside",
    "imports_unexplained",
    "imports_platform",
)


# --- Declared dependencies -----------------------------------------------------------------


def _listed(value: Any) -> list[str]:
    """A setting that is one pattern or a list of them."""
    if not value:
        return []
    return [str(v) for v in value] if isinstance(value, list) else [str(value)]


def _count(value: Any) -> int | None:
    """`all` (or nothing) is None; anything else is a number."""
    return None if value in (None, "all") else int(value)


@dataclass(frozen=True)
class Comparison:
    """How one kind of manifest's dependency names are compared with import paths."""

    split: re.Pattern[str] | None
    parts: int | None  # leading parts that must match; None: all
    any_part: bool  # the import's first segment against any one part instead
    ignore: re.Pattern[str] | None
    prefix: bool

    @classmethod
    def from_settings(cls, match: Mapping[str, Any]) -> Comparison:
        parts = match.get("parts", "all")
        return cls(
            re.compile(match["split"]) if match.get("split") else None,
            None if parts == "any" else _count(parts),
            parts == "any",
            re.compile(match["ignore"]) if match.get("ignore") else None,
            bool(match.get("prefix", False)),
        )

    def norm(self, text: str) -> str:
        return self.ignore.sub("", text.lower()) if self.ignore is not None else text

    def parts_of(self, name: str) -> tuple[str, ...]:
        raw = self.split.split(name) if self.split is not None else [name]
        return tuple(n for p in raw if p and (n := self.norm(p)))

    def key(self, name: str) -> tuple[str, ...]:
        parts = self.parts_of(name)
        return parts if self.any_part or self.parts is None else parts[: self.parts]

    def _same(self, segment: str, part: str) -> bool:
        return segment == part or (self.prefix and bool(segment) and part.startswith(segment))

    def matches(self, key: tuple[str, ...], segments: Sequence[str]) -> bool:
        if not key or not segments:
            return False
        if self.any_part:
            first = self.norm(segments[0])
            return any(self._same(first, part) for part in key)
        if len(segments) < len(key):
            return False
        return all(self._same(self.norm(segments[i]), part) for i, part in enumerate(key))


@dataclass(frozen=True)
class ManifestKind:
    file: str
    languages: frozenset[str]
    comparison: Comparison
    own_parts: int | None  # leading parts of the project's own name that mark its family
    json_sections: tuple[str, ...] = ()
    json_own_key: str | None = None
    json_own_sections: tuple[str, ...] = ()
    names: re.Pattern[str] | None = None
    own_names: tuple[re.Pattern[str], ...] = ()

    @classmethod
    def from_settings(cls, entry: Mapping[str, Any]) -> ManifestKind:
        spec = entry.get("json") or {}
        return cls(
            file=str(entry["file"]),
            languages=frozenset(entry.get("languages") or ()),
            comparison=Comparison.from_settings(entry.get("match") or {}),
            own_parts=_count(entry.get("own_parts")),
            json_sections=tuple(spec.get("sections") or ()),
            json_own_key=spec.get("own_key"),
            json_own_sections=tuple(spec.get("own_sections") or ()),
            names=re.compile(entry["names"]) if entry.get("names") else None,
            own_names=tuple(re.compile(p) for p in _listed(entry.get("own_name"))),
        )

    @property
    def is_json(self) -> bool:
        return bool(self.json_sections)

    def read(self, content: bytes) -> tuple[set[str], set[str], set[str]] | None:
        """(dependency names, the project's own names, names the project provides), or
        None when the file cannot be read."""
        text = content.decode("utf-8", errors="replace")
        deps: set[str] = set()
        own: set[str] = set()
        provided: set[str] = set()
        if self.is_json:
            try:
                data = json.loads(text)
            except ValueError:
                return None
            if not isinstance(data, dict):
                return None
            for section in self.json_sections:
                value = data.get(section)
                if isinstance(value, dict):
                    deps.update(str(k) for k in value)
            if self.json_own_key and isinstance(data.get(self.json_own_key), str):
                own.add(data[self.json_own_key])
            for section in self.json_own_sections:
                value = data.get(section)
                if isinstance(value, dict):
                    provided.update(str(k) for k in value)
            return deps, own, provided
        if self.names is not None:
            deps.update(m.group(1) for m in self.names.finditer(text))
        for pattern in self.own_names:
            m = pattern.search(text)
            if m is not None:
                own.add(m.group(1))
        return deps, own, provided

    def declared(
        self, deps: Iterable[str], own: Iterable[str], provided: Iterable[str]
    ) -> frozenset[tuple[str, ...]]:
        """The comparison keys of the dependencies that are not the project's own: a
        dependency in the family of the project's own name (its first `own_parts`
        parts), or one the project provides itself, is left out."""
        c = self.comparison
        width = self.own_parts
        families = {c.parts_of(n)[:width] if width else c.parts_of(n) for n in own}
        families.discard(())
        provided_parts = {c.parts_of(n) for n in provided}
        out = set()
        for name in deps:
            parts = c.parts_of(name)
            if not parts or parts in provided_parts:
                continue
            if (parts[:width] if width else parts) in families:
                continue
            key = c.key(name)
            if key:
                out.add(key)
        return frozenset(out)


@dataclass
class Dependencies:
    """The dependencies declared at one snapshot, per language."""

    by_language: dict[str, list[tuple[Comparison, frozenset[tuple[str, ...]]]]]
    manifests: int  # manifest files found
    unreadable: list[str]  # paths of manifests that could not be read
    _cache: dict[tuple[str, str], bool] = field(default_factory=dict)

    def explains(self, language: str | None, path: ImportPath) -> bool:
        if language is None or not path.segments:
            return False
        key = (language, path.text)
        found = self._cache.get(key)
        if found is None:
            found = any(
                _declared(comparison, deps, path.segments)
                for comparison, deps in self.by_language.get(language, ())
            )
            self._cache[key] = found
        return found


def _declared(
    comparison: Comparison, deps: frozenset[tuple[str, ...]], segments: Sequence[str]
) -> bool:
    if comparison.prefix or comparison.any_part:
        return any(comparison.matches(dep, segments) for dep in deps)
    normal = tuple(comparison.norm(s) for s in segments)
    return any(normal[:n] in deps for n in range(1, len(normal) + 1))


class ManifestReader:
    """Reads dependency manifests from the clone, each content once per run."""

    def __init__(self, clone_dir: Path, entries: Iterable[Mapping[str, Any]]) -> None:
        self.clone_dir = clone_dir
        self.kinds = [ManifestKind.from_settings(e) for e in entries]
        self._contents: dict[str, bytes | None] = {}

    def kind_of(self, path: str) -> ManifestKind | None:
        name = path.rsplit("/", 1)[-1]
        for kind in self.kinds:
            if fnmatch.fnmatchcase(name, kind.file):
                return kind
        return None

    def at(self, con: duckdb.DuckDBPyConnection, repo: str, snapshot_sha: str) -> Dependencies:
        rows = con.execute(
            "SELECT path, blob_sha FROM snapshot_files WHERE repo = ? AND snapshot_sha = ? "
            "ORDER BY path",
            [repo, snapshot_sha],
        ).fetchall()
        found = [(path, blob, kind) for path, blob in rows if (kind := self.kind_of(path))]
        missing = sorted({blob for _, blob, _ in found if blob not in self._contents})
        for item in git.cat_file(self.clone_dir, missing):
            self._contents[item.object_id] = item.content if item.kind == "blob" else None
        names: dict[int, tuple[set[str], set[str], set[str]]] = {}
        unreadable: list[str] = []
        for path, blob, kind in found:
            content = self._contents.get(blob)
            result = kind.read(content) if content is not None else None
            if result is None:
                unreadable.append(path)
                continue
            bucket = names.setdefault(id(kind), (set(), set(), set()))
            for into, items in zip(bucket, result, strict=True):
                into.update(items)
        by_language: dict[str, list[tuple[Comparison, frozenset[tuple[str, ...]]]]] = {}
        for kind in self.kinds:
            keys = kind.declared(*names.get(id(kind), (set(), set(), set())))
            if not keys:
                continue
            for language in sorted(kind.languages):
                by_language.setdefault(language, []).append((kind.comparison, keys))
        return Dependencies(by_language, len(found), unreadable)


# --- Classifying imports -------------------------------------------------------------------

LINKED_COUNT = "imports_linked"
OUTSIDE = "imports_outside"
PLATFORM = "imports_platform"
UNEXPLAINED = "imports_unexplained"


class Platform:
    """The language's own library, by `linking.platform_imports`."""

    def __init__(self, patterns: Mapping[str, Sequence[str]] | None) -> None:
        self.by_language = {
            language: [re.compile(p) for p in items or []]
            for language, items in (patterns or {}).items()
        }
        self._cache: dict[tuple[str, str], bool] = {}

    def explains(self, language: str | None, path: ImportPath) -> bool:
        if language is None:
            return False
        key = (language, path.text)
        found = self._cache.get(key)
        if found is None:
            found = any(p.fullmatch(path.text) for p in self.by_language.get(language, ()))
            self._cache[key] = found
        return found


@dataclass(frozen=True)
class KnownOutside:
    """Whether an import path has a known place outside the project: a declared
    dependency or the language's own library. The linker asks it before rule 2."""

    dependencies: Dependencies
    platform: Platform

    def __call__(self, language: str | None, path: ImportPath) -> bool:
        return self.dependencies.explains(language, path) or self.platform.explains(language, path)


@dataclass
class LanguageCoverage:
    files_read: int = 0
    files_with_unread: int = 0
    imports_total: int = 0
    counts: Counter[str] = field(default_factory=Counter)
    ambiguous: int = 0  # unexplained, with a path that matched several files equally
    no_path: int = 0  # unexplained, with no readable path
    # unexplained statements by the start of their first path, to show what they are
    unexplained_by_start: Counter[str] = field(default_factory=Counter)

    def top_unexplained(self, n: int = 10) -> list[list[Any]]:
        """[start, count] pairs, most common first (a list keeps the order in JSON)."""
        ranked = sorted(self.unexplained_by_start.items(), key=lambda kv: (-kv[1], kv[0]))
        return [[start, count] for start, count in ranked[:n]]

    def row(self) -> dict[str, int]:
        return {
            "files_read": self.files_read,
            "files_with_unread": self.files_with_unread,
            "imports_total": self.imports_total,
            "imports_linked": self.counts[LINKED_COUNT],
            "imports_outside": self.counts[OUTSIDE],
            "imports_platform": self.counts[PLATFORM],
            "imports_unexplained": self.counts[UNEXPLAINED],
        }


def snapshot_coverage(
    links: SnapshotLinks, dependencies: Dependencies, platform: Platform
) -> dict[str, LanguageCoverage]:
    """Per language: the coverage counts of one snapshot."""
    out: dict[str, LanguageCoverage] = {}
    for f in links.files.values():
        if f.language is None:
            continue
        entry = out.setdefault(f.language, LanguageCoverage())
        if f.read:
            entry.files_read += 1
            entry.files_with_unread += int(f.has_problems)

    lines: dict[str, set[int]] = defaultdict(set)
    names: dict[str, set[str]] = defaultdict(set)
    for src, _dst, _rule, line, name in links.rows:
        lines[src].add(line)
        if name is not None:
            names[src].add(name)

    for outcome in links.imports:
        if outcome.language is None:
            continue
        entry = out.setdefault(outcome.language, LanguageCoverage())
        entry.imports_total += 1
        src_lines = lines.get(outcome.path, set())
        src_names = names.get(outcome.path, set())
        if (
            any(s in (LINKED, SELF) for s in outcome.statuses)
            or any(outcome.line <= x <= outcome.end_line for x in src_lines)
            or any(
                not p.quoted and len(p.segments) == 1 and p.segments[0] in src_names
                for p in outcome.paths
            )
        ):
            entry.counts[LINKED_COUNT] += 1
        elif any(dependencies.explains(outcome.language, p) for p in outcome.paths):
            entry.counts[OUTSIDE] += 1
        elif any(platform.explains(outcome.language, p) for p in outcome.paths):
            entry.counts[PLATFORM] += 1
        else:
            entry.counts[UNEXPLAINED] += 1
            if not outcome.paths:
                entry.no_path += 1
                entry.unexplained_by_start["(no path)"] += 1
                continue
            if AMBIGUOUS in outcome.statuses:
                entry.ambiguous += 1
            entry.unexplained_by_start[_start(outcome.paths[0])] += 1
    return dict(sorted(out.items()))


def _start(path: ImportPath) -> str:
    """The first segments of a path: two of a quoted path, three of an unquoted one."""
    if path.quoted:
        return "/".join(path.segments[:2])
    return ".".join(path.segments[:3])


def insert_coverage(
    con: duckdb.DuckDBPyConnection,
    repo: str,
    snapshot_sha: str,
    coverage: Mapping[str, LanguageCoverage],
) -> None:
    for language in sorted(coverage):
        row = coverage[language].row()
        con.execute(
            f"INSERT INTO parse_coverage ({', '.join(COVERAGE_COLUMNS)}) "
            f"VALUES ({', '.join('?' for _ in COVERAGE_COLUMNS)})",
            [repo, snapshot_sha, language, *(row[c] for c in COVERAGE_COLUMNS[3:])],
        )
