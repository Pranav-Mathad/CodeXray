"""Line origin in the report: the shares of a finding's lines and of a map node's lines.

Spec: spec.md §5.6, §12.2 (AI-generated risk), §12.4, §14.

Stage 1 credits every line of a production file at END to its landed change and stores
the result in `line_origin`. Here:

- a finding's lines are the distinct lines its evidence of kind `lines` cites at END (a
  line cited twice counts once); its shares are taken over those of them that have a
  recorded origin;
- a file node's share is taken over its lines with a recorded origin, and a module node's
  over all such lines of its files. Only production files have a recorded origin, so a
  test or generated file, and a module of them alone, shows 0.

The AI-marked share counts lines whose landed change has a strong explicit marker. Lines
whose change has only a weak marker are counted apart and named in the note (spec.md
§5.4). A run made before line origin was collected gives 0 everywhere and says so.

Shares are rounded to `SHARE_PLACES`, so a second run gives the same bytes.
"""

from __future__ import annotations

from bisect import bisect_right
from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date
from typing import Any

import duckdb

from codexray.core import contracts as c
from codexray.core.errors import CodeXrayError
from codexray.repository.origin import era_names

# The same places as the other shares the report writes.
SHARE_PLACES = 4
COVERAGE_KEY = "line_origin"
STRONG, WEAK = "strong", "weak"

NOT_COLLECTED = (
    "Line origin was not collected in this run, so both shares are shown as 0 and are not measured."
)


@dataclass
class _Ranges:
    """The origin ranges of one path, sorted by first line."""

    starts: list[int] = field(default_factory=list)
    # (first line, last line, after the sponsor date, marker strength or "")
    rows: list[tuple[int, int, bool, str]] = field(default_factory=list)


@dataclass
class LineOrigin:
    """The `line_origin` rows of the END snapshot, read once for the whole report."""

    collected: bool
    sponsor_date: str
    by_path: dict[str, _Ranges]
    after_lines: dict[str, int]  # per path: lines whose landed change is after the sponsor date
    origin_lines: dict[str, int]  # per path: lines with a recorded origin

    # --- Findings ------------------------------------------------------------------------

    def finding_origin(self, evidence: Sequence[c.Evidence], end_sha: str) -> c.Origin:
        """The shares of the distinct lines a finding's line evidence cites at END."""
        spans: dict[str, list[tuple[int, int]]] = defaultdict(list)
        for record in evidence:
            if record.kind == "lines" and record.snapshot_sha == end_sha:
                # Line evidence always has a path and both lines (contracts.Evidence).
                spans[record.path].append((record.start_line, record.end_line))  # type: ignore[index,arg-type]
        merged = {path: _merge(found) for path, found in spans.items()}
        cited = sum(last - first + 1 for runs in merged.values() for first, last in runs)
        if not self.collected:
            return c.Origin(lines_after_2025_03=0.0, lines_ai_marked=0.0, note=NOT_COLLECTED)

        based = after = strong = weak = 0
        for path in sorted(merged):
            ranges = self.by_path.get(path)
            if ranges is None:
                continue
            for first, last in merged[path]:
                i = max(0, bisect_right(ranges.starts, first) - 1)
                while i < len(ranges.rows) and ranges.rows[i][0] <= last:
                    start, end, is_after, marker = ranges.rows[i]
                    n = min(end, last) - max(start, first) + 1
                    if n > 0:
                        based += n
                        after += n if is_after else 0
                        strong += n if marker == STRONG else 0
                        weak += n if marker == WEAK else 0
                    i += 1

        if not based:
            return c.Origin(
                lines_after_2025_03=0.0,
                lines_ai_marked=0.0,
                note=_no_origin_note(cited, evidence),
            )
        return c.Origin(
            lines_after_2025_03=share(after, based),
            lines_ai_marked=share(strong, based),
            note=_measured_note(based, cited, weak),
        )

    # --- Map nodes -----------------------------------------------------------------------

    def path_lines(self, path: str) -> tuple[int, int]:
        """(lines after the sponsor date, lines with a recorded origin) of one file."""
        return self.after_lines.get(path, 0), self.origin_lines.get(path, 0)

    # --- Limits --------------------------------------------------------------------------

    def limits(self) -> list[str]:
        if not self.collected:
            return [
                "Report: line origin was not collected in this run, so the share of lines "
                f"that arrived after {self.sponsor_date} and the AI-marked share of each "
                "finding are shown as 0 and are not measured."
            ]
        return [
            f"Report: the share of lines that arrived after {self.sponsor_date} is measured "
            "from line origin at END, for production files only: test and generated files "
            "have no recorded origin and show 0, and a module counts only its files on the "
            "map. A finding's shares count the distinct lines "
            "its evidence cites that have a recorded origin.",
            "Report: line origin is the last change to touch a line, which is not always the "
            "change that first wrote it. The AI-marked share counts strong explicit markers "
            "only, so it is a lower bound; lines with only a weak marker are kept apart and "
            "named in the finding's note.",
        ]


def share(part: int, whole: int) -> float:
    """`part / whole` rounded to `SHARE_PLACES`, or 0.0 when `whole` is 0."""
    return round(part / whole, SHARE_PLACES) + 0.0 if whole else 0.0


def load(
    con: duckdb.DuckDBPyConnection,
    manifest: c.Manifest,
    end_sha: str,
    settings: Mapping[str, Any],
) -> LineOrigin:
    """Read `line_origin` at END, or an empty record for a run made before it existed."""
    sponsor = str(settings["repository"]["ai_evidence"]["sponsor_date"])
    collected = COVERAGE_KEY in manifest.coverage
    origin = LineOrigin(
        collected=collected, sponsor_date=sponsor, by_path={}, after_lines={}, origin_lines={}
    )
    if not collected:
        return origin
    before_era, after_era = era_names(date.fromisoformat(sponsor))
    rows = con.execute(
        """
        SELECT l.path, l.start_line, l.end_line, l.era,
               CASE WHEN l.ai_label = 'ai_attributed' THEN coalesce(k.ai_strength, '') ELSE ''
               END
        FROM line_origin l
        LEFT JOIN commits k ON k.repo = l.repo AND k.sha = l.commit_sha
        WHERE l.repo = ? AND l.snapshot_sha = ?
        ORDER BY l.path, l.start_line
        """,
        [manifest.repo, end_sha],
    ).fetchall()
    unknown = sorted({row[3] for row in rows} - {before_era, after_era})
    if unknown:
        raise CodeXrayError(
            f"line_origin holds era {unknown[0]}, which the sponsor date in settings "
            f"({sponsor}) does not give; run `codexray ingest` again"
        )
    for path, start, end, era, marker in rows:
        ranges = origin.by_path.setdefault(path, _Ranges())
        is_after = era == after_era
        ranges.starts.append(start)
        ranges.rows.append((start, end, is_after, marker))
        size = end - start + 1
        origin.origin_lines[path] = origin.origin_lines.get(path, 0) + size
        if is_after:
            origin.after_lines[path] = origin.after_lines.get(path, 0) + size
    return origin


def _merge(spans: Sequence[tuple[int, int]]) -> list[tuple[int, int]]:
    """Overlapping or touching line spans joined, sorted."""
    out: list[tuple[int, int]] = []
    for first, last in sorted(spans):
        if out and first <= out[-1][1] + 1:
            out[-1] = (out[-1][0], max(out[-1][1], last))
        else:
            out.append((first, last))
    return out


def _measured_note(based: int, cited: int, weak: int) -> str:
    if based == cited == 1:
        first = "Based on the finding's one evidence line"
    elif based == cited:
        first = f"Based on all {cited} of the finding's evidence lines"
    else:
        first = f"Based on {based} of the finding's {cited} evidence lines"
    first += ", credited" if based == 1 else ", each credited"
    first += (
        " to the last change that touched it, which is not always the change that first wrote it."
    )
    second = "The AI share counts strong explicit markers only, so it is a lower bound"
    if weak and based == 1:
        second += "; the line has only a weak marker and is not counted in it."
    elif weak == 1:
        second += "; 1 of these lines has only a weak marker and is not counted in it."
    elif weak:
        second += f"; {weak} of these lines have only a weak marker and are not counted in it."
    else:
        second += "."
    return f"{first} {second}"


def _no_origin_note(cited: int, evidence: Sequence[c.Evidence]) -> str:
    if cited:
        which = (
            "the finding's one evidence line has no recorded origin"
            if cited == 1
            else f"none of the finding's {cited} evidence lines has a recorded origin"
        )
        return (
            f"No line origin applies: {which}, and origin is recorded for production files at "
            "END only. Both shares are 0."
        )
    if evidence and all(record.kind == "commits" for record in evidence):
        return (
            "No line origin applies: the finding's evidence is commits, not lines, so both "
            "shares are 0."
        )
    return "No line origin applies: the finding has no evidence lines at END, so both shares are 0."
