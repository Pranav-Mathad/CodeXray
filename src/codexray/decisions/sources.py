"""Decision sources: the files at END where a project states or enforces its structure
(spec.md §8.1, §9.1), cut into one source per job A call.

The patterns are data in `settings["judge"]["job_a"]`. Each group names a kind
(`enforced` or `written`), a label for the report and path globs (`fnmatch`, so `*`
also crosses folders). A file belongs to the first group that matches it.

- A group with `blocks` keeps only those parts of a file: a block runs from a line that
  contains one of the given texts to the next non-blank line indented no deeper than it,
  so a build-file section or a lint-rule entry comes out whole.
- A file shorter than the group's `min_lines` is skipped and listed, with the reason.
- Anything longer than `max_lines` is cut into parts. A cut goes after a blank line, and
  prefers the one before a heading, then the one before the least indented line, then
  the latest one, so parts tend to end between sections.

Every source keeps its path and its first and last line, which become the evidence of
any rule proposed from it.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable
from dataclasses import dataclass
from fnmatch import fnmatchcase
from typing import Any


@dataclass(frozen=True)
class Source:
    path: str
    first: int  # 1-based, inclusive
    last: int
    kind: str  # enforced | written
    label: str
    part: int  # 1-based part of this file, or of this block
    parts: int
    text: tuple[str, ...]  # lines first..last

    @property
    def id(self) -> str:
        return f"{self.path}#{self.first}-{self.last}"


@dataclass(frozen=True)
class Skipped:
    path: str
    label: str
    reason: str


def match_group(path: str, groups: list[dict[str, Any]], exclude: Iterable[str]) -> int | None:
    """Index of the first group whose globs match `path`, or None."""
    if any(fnmatchcase(path, glob) for glob in exclude):
        return None
    for index, group in enumerate(groups):
        if any(fnmatchcase(path, glob) for glob in group["paths"]):
            return index
    return None


def find_sources(
    files: Iterable[tuple[str, str]],
    read: Callable[[str], list[str] | None],
    settings: dict[str, Any],
) -> tuple[list[Source], list[Skipped]]:
    """Sources and skipped files for `files` (path, blob_sha), sorted by path and line.

    `read(blob_sha)` returns the file's lines, or None for a binary file.
    `settings` is `settings["judge"]["job_a"]`.
    """
    groups = list(settings["sources"])
    exclude = list(settings.get("exclude") or [])
    max_lines = int(settings["max_lines"])
    sources: list[Source] = []
    skipped: list[Skipped] = []
    for path, blob in sorted(files):
        index = match_group(path, groups, exclude)
        if index is None:
            continue
        group = groups[index]
        label, kind = str(group["label"]), str(group["kind"])
        lines = read(blob)
        if lines is None:
            skipped.append(Skipped(path, label, "not a text file"))
            continue
        min_lines = int(group.get("min_lines") or 0)
        if sum(1 for line in lines if line.strip()) < min_lines:
            skipped.append(Skipped(path, label, f"fewer than {min_lines} non-blank lines"))
            continue
        if group.get("blocks"):
            spans = _blocks(lines, list(group["blocks"]))
            if not spans:
                continue  # the file is a build file without the rule section
        else:
            spans = [(1, len(lines))] if lines else []
        for first, last in spans:
            cuts = _parts(lines, first, last, max_lines)
            for number, (a, b) in enumerate(cuts, start=1):
                text = tuple(lines[a - 1 : b])
                sources.append(Source(path, a, b, kind, label, number, len(cuts), text))
    return sources, skipped


def _indent(line: str) -> int:
    return len(line) - len(line.lstrip())


def _blocks(lines: list[str], starts: list[str]) -> list[tuple[int, int]]:
    """(first, last) of every block, in line order; a block inside another is not repeated."""
    spans: list[tuple[int, int]] = []
    covered_to = 0
    for i, line in enumerate(lines, start=1):
        if i <= covered_to or not any(text in line for text in starts):
            continue
        depth = _indent(line)
        end = len(lines)
        for j in range(i + 1, len(lines) + 1):
            other = lines[j - 1]
            if other.strip() and _indent(other) <= depth:
                end = j
                break
        spans.append((i, end))
        covered_to = end
    return spans


def _parts(lines: list[str], first: int, last: int, max_lines: int) -> list[tuple[int, int]]:
    """Cut first..last into spans of at most `max_lines` lines."""
    spans = []
    start = first
    while last - start + 1 > max_lines:
        limit = start + max_lines - 1
        best: tuple[int, int, int] | None = None
        cut = limit
        for i in range(start + max_lines // 2, limit + 1):
            if lines[i - 1].strip():
                continue
            following = next((x for x in lines[i:last] if x.strip()), "")
            score = (0 if following.startswith("#") else 1, _indent(following), -i)
            if best is None or score < best:
                best, cut = score, i
        spans.append((start, cut))
        start = cut + 1
    if start <= last:
        spans.append((start, last))
    return spans
