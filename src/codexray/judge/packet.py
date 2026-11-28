"""The packet for job B: one finding, its facts, and the code that shows it (spec.md §8.2).

Facts come first, then the neighbourhood (the strongest links around the finding's
modules), the history of its files, and 2 to 4 code slices with every line numbered:
the offending lines with context on both sides, then the imported declaration, the class
outline or the other evidence, never a whole file over the limit. A file too long to show
is shown as an outline: the first line of each of its definitions.

Slices are cut from the finding's own evidence records and keep their evidence ids, so a
citation names a record the finding already carries. No line is shown twice: a record
whose lines are already in an earlier slice is cited through that slice. Contents are
read from the clone by `blob_sha`, never from a working tree. The packet text is built in
a fixed order, so the same finding always gives the same text and the same cache key.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import duckdb

from codexray.core.contracts import Decision, Evidence, Finding
from codexray.judge.types import Packet, Slice
from codexray.model.rollup import Tree
from codexray.repository import git

# Evidence roles in the order their slices are shown.
ORDER = (
    "offending",
    "imported declaration",
    "class outline",
    "longest function",
    "complex function",
    "partner file",
    "direct user",
    "rule source",
)


@dataclass
class Sources:
    """What packets read beyond the finding itself, loaded once per run."""

    con: duckdb.DuckDBPyConnection
    repo: str
    end_sha: str
    end_date: str
    clone_dir: Path
    tree: Tree
    module_links: dict[tuple[str, str], int]
    _blobs: dict[str, list[str]] = field(default_factory=dict)
    _outlines: dict[str, list[tuple[int, str]]] = field(default_factory=dict)

    def lines(self, blob_sha: str) -> list[str]:
        if blob_sha not in self._blobs:
            text = ""
            for item in git.cat_file(self.clone_dir, [blob_sha]):
                if item.content is not None:
                    text = item.content.decode("utf-8", errors="replace")
            self._blobs[blob_sha] = text.splitlines()
        return self._blobs[blob_sha]

    def outline(self, blob_sha: str) -> list[tuple[int, str]]:
        """(line, name) of every definition in a file, in line order."""
        if blob_sha not in self._outlines:
            self._outlines[blob_sha] = [
                (int(line), name)
                for line, name in self.con.execute(
                    "SELECT start_line, name FROM definitions WHERE blob_sha = ? "
                    "ORDER BY start_line, name",
                    [blob_sha],
                ).fetchall()
            ]
        return self._outlines[blob_sha]


def build_packet(
    finding: Finding,
    decision: Decision | None,
    sources: Sources,
    settings: Mapping[str, Any],
) -> tuple[Packet, str]:
    """The packet and its canonical text. `settings` is `settings["judge"]["packet"]`."""
    numbered = _slices(finding, sources, settings)
    slices = [slice_ for slice_, _ in numbered]
    facts = {f.key: f.value for f in finding.facts}
    paths = sorted(
        {e.path for e in finding.evidence if e.path}
        | {
            t.node_id.removeprefix("F:").split("#")[0]
            for t in finding.targets
            if t.node_id.startswith("F:")
        }
    )
    packet = Packet(
        finding_id=finding.id,
        finding_type=finding.type,
        facts=facts,
        slices=slices,
        paths=paths,
    )
    return packet, _text(finding, decision, packet, numbered, sources)


def _slices(
    finding: Finding, sources: Sources, settings: Mapping[str, Any]
) -> list[tuple[Slice, list[int]]]:
    """Slices in display order, each with the line number of every line it shows."""
    context = int(settings["context_lines"])
    budget = int(settings["max_slice_lines_total"])
    max_slices = int(settings["max_slices"])
    whole_max = int(settings["whole_file_max_lines"])

    def rank(e: Evidence) -> tuple[int, str]:
        role = e.role
        for index, prefix in enumerate(ORDER):
            if role.startswith(prefix):
                return index, e.id
        return len(ORDER), e.id

    lines_evidence = sorted(
        (e for e in finding.evidence if e.kind == "lines" and e.blob_sha), key=rank
    )
    chosen: list[tuple[Slice, list[int]]] = []
    used = 0
    for e in lines_evidence:
        if len(chosen) >= max_slices:
            break
        content = sources.lines(e.blob_sha or "")
        if not content:
            continue
        start, end = e.start_line or 1, min(e.end_line or 1, len(content))
        span = end - start + 1
        shown = [(s.start_line, s.end_line) for s, _ in chosen if s.path == e.path]
        if any(a <= start and end <= b for a, b in shown):
            continue  # already on screen; it can be cited through the slice that shows it
        if e.role.startswith("offending") or span <= min(context * 2 + 1, budget - used):
            lo, hi = max(1, start - context), min(len(content), end + context)
            for a, b in shown:  # never show a line twice
                if a <= lo <= b:
                    lo = b + 1
                if a <= hi <= b:
                    hi = a - 1
            if hi < lo or hi - lo + 1 > budget - used:
                continue
            text = "\n".join(content[lo - 1 : hi])
            chosen.append((Slice(e.id, e.path or "", lo, hi, text), list(range(lo, hi + 1))))
            used += hi - lo + 1
            continue
        if span <= whole_max and span <= budget - used:
            text = "\n".join(content[start - 1 : end])
            chosen.append(
                (Slice(e.id, e.path or "", start, end, text), list(range(start, end + 1)))
            )
            used += span
            continue
        outline = [
            (n, content[n - 1])
            for n in sorted({n for n, _ in sources.outline(e.blob_sha or "")})
            if start <= n <= min(end, len(content))
        ][: max(0, budget - used)]
        if outline:
            text = "\n".join(line for _, line in outline)
            first, last = outline[0][0], outline[-1][0]
            chosen.append((Slice(e.id, e.path or "", first, last, text), [n for n, _ in outline]))
            used += len(outline)
    return chosen


def _text(
    finding: Finding,
    decision: Decision | None,
    packet: Packet,
    numbered: list[tuple[Slice, list[int]]],
    sources: Sources,
) -> str:
    out = [
        f"Finding: {finding.id}",
        f"Type: {finding.type}",
        f"Snapshot: {sources.end_sha} ({sources.end_date})",
    ]
    if decision is not None:
        where = decision.source.path or decision.source.kind
        out.append(f'Decision: "{decision.statement}" (source: {where}, id {decision.id})')
    out.append("Targets: " + ", ".join(f"{t.node_id} ({t.role})" for t in finding.targets))
    out.append("")
    out.append("Facts:")
    for fact in finding.facts:
        unit = f" {fact.unit}" if fact.unit else ""
        out.append(f"- {fact.key} = {fact.value}{unit}")
    out.append("")
    out.append("Neighbourhood (links between modules, strongest first):")
    out += [f"- {line}" for line in _neighbourhood(finding, sources)] or ["- none on the map"]
    out.append("")
    out.append("History of the files in the evidence:")
    out += [f"- {line}" for line in _history(packet.paths, sources)] or ["- no changes recorded"]
    out.append("")
    out.append("Code (each line shows its line number):")
    for s, numbers in numbered:
        out.append(f"[{s.evidence_id}] {s.path} lines {s.start_line}-{s.end_line}")
        for number, line in zip(numbers, s.text.split("\n"), strict=True):
            out.append(f"{number:>6} | {line}")
        out.append("")
    return "\n".join(out).rstrip() + "\n"


def _neighbourhood(finding: Finding, sources: Sources, limit: int = 6) -> list[str]:
    modules = set()
    for t in finding.targets:
        node = t.node_id.split("#")[0]
        if node in sources.tree.level:
            modules.add(sources.tree.lift(node, "module"))
    around = [
        (count, a, b)
        for (a, b), count in sources.module_links.items()
        if a != b and (a in modules or b in modules)
    ]
    around.sort(key=lambda x: (-x[0], x[1], x[2]))
    return [f"{a} uses {b}: {count} links" for count, a, b in around[:limit]]


def _history(paths: list[str], sources: Sources) -> list[str]:
    if not paths:
        return []
    rows = sources.con.execute(
        "SELECT f.canonical_path, min(c.committer_date), max(c.committer_date), count(*) "
        "FROM file_changes f JOIN commits c ON c.repo = f.repo AND c.sha = f.sha "
        "WHERE f.repo = ? AND f.canonical_path IN (SELECT unnest(?::VARCHAR[])) "
        "AND c.committer_date < ?::DATE AND NOT c.is_bot GROUP BY 1 ORDER BY 1",
        [sources.repo, paths, sources.end_date],
    ).fetchall()
    by_path: dict[str, str] = defaultdict(str)
    for path, first, last, n in rows:
        by_path[path] = f"{path}: created {first.date()}, last changed {last.date()}, {n} changes"
    return [by_path[p] for p in paths if p in by_path]
