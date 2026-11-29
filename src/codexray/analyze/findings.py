"""Findings that need no history and no AI (spec.md §9.3): broken rule, cheap loop,
foundation on features and overloaded class.

One root cause is one finding; the lines are evidence inside it. A finding's id is
`<repo_id>/<type>/<sorted target ids joined by "|">`, with no commit, so it can be followed
across snapshots. Fact keys and target roles are those of the web bundle contract, which
`report/templates.py` reads.

Every finding also carries two facts for ranking (spec.md §11.1):

- `reach`: files using the affected code directly or at one remove (`reach_steps`,
  spec.md §9.4). The affected code is the source files of the offending links for a
  broken rule or a foundation on features, the imported declarations for a cheap loop,
  and the class's file for an overloaded class.
- `pressure`: commits touching the affected files in the ranking window before
  the snapshot date, leaving out bot, noise and planned-restructuring commits.

Every gate comes from `settings["analyze"]["gates"]`.
"""

from __future__ import annotations

import calendar
import math
import posixpath
from collections import Counter, defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any

from codexray.analyze.checks import CheckResult
from codexray.analyze.snapshot import Link, SnapshotMap
from codexray.core.contracts import Decision, Evidence, Fact, Target, to_plain

OFFENDING_IMPORT = "offending import"
OFFENDING_USE = "offending use"


@dataclass(frozen=True)
class History:
    """Counted changes, for change pressure: (canonical path, commit, committer date)."""

    changes: tuple[tuple[str, str, datetime], ...]

    def pressure(self, paths: set[str], before: date, months: int) -> int:
        start = _months_before(before, months)
        return len(
            {
                sha
                for path, sha, when in self.changes
                if path in paths and start <= when.date() < before
            }
        )


class _Builder:
    """Evidence records for one finding, numbered E1, E2, ..."""

    def __init__(self, smap: SnapshotMap) -> None:
        self.smap = smap
        self.items: list[Evidence] = []

    def add(self, role: str, path: str, start: int, end: int, blob: str | None) -> None:
        if blob is None or start < 1 or end < start:
            return
        self.items.append(
            Evidence(
                id=f"E{len(self.items) + 1}",
                repo=self.smap.repo,
                snapshot_sha=self.smap.sha,
                kind="lines",
                role=role,
                path=path,
                start_line=start,
                end_line=end,
                blob_sha=blob,
            )
        )

    def offending(self, links: Iterable[Link], limit: int) -> None:
        refs = sorted(
            (r for link in links for r in link.refs),
            key=lambda r: (r.get("path") or "", r.get("start_line") or 0),
        )
        for ref in refs[:limit]:
            role = OFFENDING_IMPORT if ref.get("role") == "import" else OFFENDING_USE
            self.add(role, ref["path"], ref["start_line"], ref["end_line"], ref.get("blob_sha"))

    def whole_file(self, role: str, file_id: str) -> None:
        f = self.smap.files[file_id]
        self.add(role, f.path, 1, f.lines or f.loc, f.blob_sha)


def structural_findings(
    smap: SnapshotMap,
    repo_id: str,
    decisions: Sequence[Decision],
    results: dict[tuple[str, str], CheckResult],
    history: History,
    settings: dict[str, Any],
) -> list[dict[str, Any]]:
    """`candidate_findings` rows for one snapshot. `settings` is the whole settings dict."""
    analyze = settings["analyze"]
    gates = analyze["gates"]
    context = _Context(
        smap,
        repo_id,
        history,
        int(analyze["reach_steps"]),
        int(settings["report"]["ranking"]["change_pressure_window_months"]),
        int(analyze["evidence"]["max_lines_per_finding"]),
    )
    acyclic = next((d.id for d in decisions if d.shape == "acyclic"), None)
    rows = (
        _broken_rules(context, decisions, results)
        + _cheap_loops(context, gates["cheap_loop"], acyclic)
        + _foundations(context, gates["foundation_on_features"], acyclic)
        + _overloaded(context, gates["overloaded_class"])
    )
    return sorted(rows, key=lambda r: r["finding_id"])


@dataclass
class _Context:
    smap: SnapshotMap
    repo_id: str
    history: History
    reach_steps: int
    window_months: int
    max_lines: int

    def finding(
        self,
        kind: str,
        decision_id: str | None,
        targets: list[Target],
        facts: list[Fact],
        evidence: _Builder,
        affected: set[str],
    ) -> dict[str, Any] | None:
        if not evidence.items:
            return None  # no fact without evidence (spec.md §4.4)
        facts = facts + [
            Fact(key="reach", value=self.reach(affected), unit="files", source="stage3.edges"),
            Fact(
                key="pressure",
                value=self.history.pressure(
                    {fid.removeprefix("F:") for fid in affected},
                    self.smap.snapshot_date,
                    self.window_months,
                ),
                unit="changes",
                source="stage1.history",
            ),
        ]
        finding_id = f"{self.repo_id}/{kind}/{'|'.join(sorted(t.node_id for t in targets))}"
        return {
            "repo": self.smap.repo,
            "snapshot_sha": self.smap.sha,
            "finding_id": finding_id,
            "type": kind,
            "decision_id": decision_id,
            "targets": [to_plain(t) for t in targets],
            "facts": [to_plain(f) for f in facts],
            "evidence": [to_plain(e) for e in evidence.items],
        }

    def reach(self, affected: set[str]) -> int:
        users: dict[str, set[str]] = defaultdict(set)
        for link in self.smap.links:
            if link.src != link.dst:
                users[link.dst].add(link.src)
        seen = set(affected)
        frontier = set(affected)
        for _ in range(self.reach_steps):
            frontier = {u for f in frontier for u in users.get(f, ())} - seen
            seen |= frontier
        return len(seen - affected)


def _broken_rules(
    ctx: _Context, decisions: Sequence[Decision], results: dict[tuple[str, str], CheckResult]
) -> list[dict[str, Any]]:
    """One finding per pair of modules, from the decision with the most exceptions between
    them (ties by decision id). Loops are reported as cheap loops instead.

    The direction with more violating links is source -> target; links the other way are
    counted in `reverse_links` and kept as evidence, so the pair has one finding id.
    """
    smap = ctx.smap
    files = smap.files
    best: dict[tuple[str, str], tuple[int, Decision, list[Link]]] = {}
    for decision in sorted(decisions, key=lambda d: d.id):
        result = results.get((decision.id, smap.sha))
        if result is None or decision.shape == "acyclic":
            continue
        groups: dict[tuple[str, str], list[Link]] = defaultdict(list)
        for link in result.exception_links:
            a, b = files[link.src].module, files[link.dst].module
            if a and b:
                groups[tuple(sorted((a, b)))].append(link)  # type: ignore[index]
        for pair, links in groups.items():
            weight = sum(smap.weight(lk) for lk in links)
            if pair not in best or weight > best[pair][0]:
                best[pair] = (weight, decision, links)

    rows = []
    for (a, b), (_, decision, links) in sorted(best.items()):
        ab = [lk for lk in links if files[lk.src].module == a]
        ba = [lk for lk in links if files[lk.src].module == b]
        w_ab, w_ba = (sum(smap.weight(lk) for lk in group) for group in (ab, ba))
        src, dst, main, reverse = (a, b, ab, ba) if w_ab >= w_ba else (b, a, ba, ab)
        evidence = _Builder(smap)
        evidence.offending(main, ctx.max_lines)
        evidence.offending(reverse, max(0, ctx.max_lines - len(evidence.items)))
        source = decision.source
        if source.path and source.lines and source.path in smap.blobs:
            evidence.add(
                "rule source",
                source.path,
                source.lines[0],
                source.lines[-1],
                smap.blobs[source.path][0],
            )
        facts = [
            Fact(
                key="violating_links",
                value=sum(smap.weight(lk) for lk in main),
                unit="links",
                source="stage5.decisions",
            ),
            Fact(
                key="files",
                value=len({lk.src for lk in main}),
                unit="files",
                source="stage5.decisions",
            ),
            Fact(
                key="reverse_links",
                value=sum(smap.weight(lk) for lk in reverse),
                unit="links",
                source="stage5.decisions",
            ),
        ]
        targets = [Target(node_id=src, role="source"), Target(node_id=dst, role="target")]
        row = ctx.finding(
            "broken_rule", decision.id, targets, facts, evidence, {lk.src for lk in links}
        )
        if row:
            rows.append(row)
    return rows


def _cheap_loops(ctx: _Context, gate: dict[str, Any], decision_id: str | None) -> list[dict]:
    smap = ctx.smap
    files = smap.files
    weights = smap.module_weights()
    rows = []
    for a, b in sorted(p for p in weights if p[0] < p[1] and (p[1], p[0]) in weights):
        ab, ba = weights[(a, b)], weights[(b, a)]
        src, dst, weak, strong = (a, b, ab, ba) if ab <= ba else (b, a, ba, ab)
        if weak > gate["max_weak_links"] or strong < gate["min_strong_to_weak_ratio"] * weak:
            continue
        weak_links = [
            lk
            for lk in smap.production_links()
            if files[lk.src].module == src and files[lk.dst].module == dst
        ]
        names = Counter(n for lk in weak_links for n in smap.names.get((lk.src, lk.dst), []))
        if names:
            symbol = min(names, key=lambda n: (-names[n], n))
            declared = sorted(
                {lk.dst for lk in weak_links if symbol in smap.names.get((lk.src, lk.dst), [])}
            )
        else:
            target_file = max(
                sorted({lk.dst for lk in weak_links}),
                key=lambda f: sum(smap.weight(lk) for lk in weak_links if lk.dst == f),
            )
            symbol = posixpath.splitext(posixpath.basename(files[target_file].path))[0]
            declared = [target_file]
        users = {
            lk.src
            for lk in smap.production_links()
            if files[lk.dst].module == src and files[lk.src].module != src
        }
        evidence = _Builder(smap)
        evidence.offending(weak_links, ctx.max_lines)
        for file_id in declared:
            evidence.whole_file("imported declaration", file_id)
        facts = [
            Fact(key="weak_links", value=weak, unit="links", source="stage3.edges"),
            Fact(key="strong_links", value=strong, unit="links", source="stage3.edges"),
            Fact(key="direct_users", value=len(users), unit="files", source="stage3.edges"),
            Fact(key="symbol", value=symbol, source="stage2.links"),
        ]
        targets = [Target(node_id=src, role="source"), Target(node_id=dst, role="target")]
        row = ctx.finding("cheap_loop", decision_id, targets, facts, evidence, set(declared))
        if row:
            rows.append(row)
    return rows


def _foundations(ctx: _Context, gate: dict[str, Any], decision_id: str | None) -> list[dict]:
    """A foundation is used by at least the gate's share of the other modules of its own
    area, counting the areas nested inside it (a module outside any area: of the other
    modules outside any area), because separate areas of one repository rarely use each
    other's modules."""
    smap = ctx.smap
    files = smap.files
    weights = smap.module_weights()
    modules = sorted({f.module for f in files.values() if f.kind == "production" and f.module})
    total = len(modules)
    if total < 2:
        return []
    peers = {m: {p for p in modules if p != m and _same_area(smap, m, p)} for m in modules}
    incoming: Counter[str] = Counter()
    outgoing: Counter[str] = Counter()
    users: dict[str, set[str]] = defaultdict(set)
    for (a, b), w in weights.items():
        outgoing[a] += w
        incoming[b] += w
        users[b].add(a)
    instability = {
        m: (outgoing[m] / (incoming[m] + outgoing[m]) if incoming[m] + outgoing[m] else 0.0)
        for m in modules
    }
    area_users = {m: users[m] & peers[m] for m in modules}
    foundations = {
        m
        for m in modules
        if peers[m]
        and instability[m] <= gate["max_instability"]
        and len(area_users[m]) >= gate["min_share_of_modules_using"] * len(peers[m])
    }
    rows = []
    for m in sorted(foundations):
        for t in sorted(t for (a, t) in weights if a == m and t not in foundations):
            links = [
                lk
                for lk in smap.production_links()
                if files[lk.src].module == m and files[lk.dst].module == t
            ]
            evidence = _Builder(smap)
            evidence.offending(links, ctx.max_lines)
            facts = [
                Fact(key="instability", value=round(instability[m], 2), source="stage3.edges"),
                Fact(
                    key="user_modules", value=len(users[m]), unit="modules", source="stage3.edges"
                ),
                Fact(key="modules_total", value=total, unit="modules", source="stage3.nodes"),
                Fact(
                    key="user_modules_in_area",
                    value=len(area_users[m]),
                    unit="modules",
                    source="stage3.edges",
                ),
                Fact(
                    key="other_modules_in_area",
                    value=len(peers[m]),
                    unit="modules",
                    source="stage3.nodes",
                ),
                Fact(
                    key="feature_links", value=weights[(m, t)], unit="links", source="stage3.edges"
                ),
            ]
            targets = [Target(node_id=m, role="source"), Target(node_id=t, role="target")]
            row = ctx.finding(
                "foundation_on_features",
                decision_id,
                targets,
                facts,
                evidence,
                {lk.src for lk in links},
            )
            if row:
                rows.append(row)
    return rows


def _same_area(smap: SnapshotMap, module: str, other: str) -> bool:
    """`other` is in `module`'s area or an area inside it; both outside any area also match."""
    own, theirs = smap.areas.get(module, ()), smap.areas.get(other, ())
    return own[0] in theirs if own else not theirs


def _overloaded(ctx: _Context, gate: dict[str, Any]) -> list[dict[str, Any]]:
    smap = ctx.smap
    files = smap.files
    classes = [c for c in smap.classes if files[c.file_id].kind == "production"]
    if not classes:
        return []
    uses: dict[str, set[str]] = defaultdict(set)
    used_by: dict[str, set[str]] = defaultdict(set)
    for link in smap.production_links():
        uses[link.src].add(link.dst)
        used_by[link.dst].add(link.src)
    lines = {c.id: c.end_line - c.start_line + 1 for c in classes}
    deps = {c.id: len(uses[c.file_id]) for c in classes}
    top_lines = _top_threshold(list(lines.values()), gate["top_share_lines"])
    top_deps = _top_threshold(list(deps.values()), gate["top_share_dependencies"])

    rows = []
    for c in sorted(classes, key=lambda c: c.id):
        direct = len(used_by[c.file_id])
        if lines[c.id] < top_lines or deps[c.id] < top_deps or direct < gate["min_direct_users"]:
            continue
        f = files[c.file_id]
        inside = [
            fn
            for fn in smap.functions.get(f.blob_sha or "", [])
            if c.start_line <= fn.start_line and fn.end_line <= c.end_line
        ]
        longest = sorted(inside, key=lambda fn: (-fn.length, fn.start_line, fn.name))[:3]
        evidence = _Builder(smap)
        evidence.add("class outline", f.path, c.start_line, c.end_line, f.blob_sha)
        for fn in longest:
            evidence.add("longest function", f.path, fn.start_line, fn.end_line, f.blob_sha)
        described = [f"`{fn.name}` (lines {fn.start_line}–{fn.end_line})" for fn in longest]
        listed = _join(described) if described else "not read"
        facts = [
            Fact(key="lines", value=lines[c.id], unit="lines", source="stage3.nodes"),
            Fact(key="dependencies", value=deps[c.id], unit="files", source="stage3.edges"),
            Fact(key="direct_users", value=direct, unit="files", source="stage3.edges"),
            Fact(key="longest_functions", value=listed, source="stage2.functions"),
        ]
        targets = [Target(node_id=c.id, role="class")]
        row = ctx.finding("overloaded_class", None, targets, facts, evidence, {c.file_id})
        if row:
            rows.append(row)
    return rows


def _top_threshold(values: list[int], share: float) -> int:
    """The smallest value still in the top `share` of `values`."""
    ordered = sorted(values, reverse=True)
    return ordered[max(1, math.ceil(share * len(ordered))) - 1]


def _join(parts: list[str]) -> str:
    return parts[0] if len(parts) == 1 else ", ".join(parts[:-1]) + " and " + parts[-1]


def _months_before(day: date, months: int) -> date:
    index = day.year * 12 + day.month - 1 - months
    year, month = divmod(index, 12)
    month += 1
    return date(year, month, min(day.day, calendar.monthrange(year, month)[1]))
