"""Findings that need history (spec.md §9.3) and the emerging hotspots (spec.md §12.2).

- **Shaky foundation**: a production file in the top tenth for direct users and the top
  tenth for changes in the window.
- **Hidden partners**: two files in different modules that changed together often, with
  no link between them (`analyze/cochange.py`).
- **Large, complex, often changed**: a production file with enough changes in the
  window; score is changes times branch count. Supporting detail, so only the highest
  `max_findings` scores are kept, and ranking keeps them out of the top list.
- **Emerging hotspots**: files whose change rate jumped (`analyze/trends.py`).

History comes from `commits` and `file_changes` by canonical path. Bot commits are left
out everywhere, and so are noise and planned-restructuring commits, which are not changes
to the design. Every window ends at the snapshot's date, never at today's date, so the
same code serves every snapshot.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any

from codexray.analyze.cochange import hidden_partners
from codexray.analyze.findings import (
    History,
    _Builder,
    _Context,
    _join,
    _months_before,
    _top_threshold,
)
from codexray.analyze.snapshot import SnapshotMap
from codexray.analyze.trends import emerging_hotspots
from codexray.core.contracts import Evidence, Fact, Target


@dataclass(frozen=True)
class Change:
    path: str  # canonical path
    sha: str
    when: datetime  # committer date, UTC
    counted: bool  # not a bot, noise or planned-restructuring commit


def history_findings(
    smap: SnapshotMap,
    repo_id: str,
    changes: Sequence[Change],
    history: History,
    settings: dict[str, Any],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """(`candidate_findings` rows, `hotspots` rows) for one snapshot."""
    analyze = settings["analyze"]
    gates = analyze["gates"]
    ctx = _Context(
        smap,
        repo_id,
        history,
        int(analyze["reach_steps"]),
        int(settings["report"]["ranking"]["change_pressure_window_months"]),
        int(analyze["evidence"]["max_lines_per_finding"]),
    )
    production = {f.id.removeprefix("F:"): f for f in smap.files.values() if f.kind == "production"}
    before = smap.snapshot_date
    counted = [c for c in changes if c.counted and c.when.date() < before]
    max_commits = int(analyze["evidence"]["max_commits_per_record"])

    rows = (
        _shaky(ctx, gates["shaky_foundation"], production, counted, max_commits)
        + _partners(ctx, gates["hidden_partners"], production, counted, max_commits)
        + _large_complex(ctx, gates["large_complex_changed"], production, counted)
    )
    hotspots = _hotspots(smap, analyze["emerging_hotspots"], production, changes, counted)
    return sorted(rows, key=lambda r: r["finding_id"]), hotspots


def _in_window(changes: Sequence[Change], before: date, months: int) -> list[Change]:
    start = _months_before(before, months)
    return [c for c in changes if start <= c.when.date() < before]


def _commits_by_path(changes: Sequence[Change]) -> dict[str, set[str]]:
    by_path: dict[str, set[str]] = defaultdict(set)
    for c in changes:
        by_path[c.path].add(c.sha)
    return by_path


def _commit_evidence(builder: _Builder, role: str, commits: set[str], limit: int) -> None:
    """One record citing the commits, the first `limit` by id."""
    if not commits:
        return
    builder.items.append(
        Evidence(
            id=f"E{len(builder.items) + 1}",
            repo=builder.smap.repo,
            snapshot_sha=builder.smap.sha,
            kind="commits",
            role=role,
            commits=sorted(commits)[:limit],
        )
    )


def _shaky(
    ctx: _Context, gate: dict, production: dict, counted: Sequence[Change], max_commits: int
) -> list[dict]:
    smap = ctx.smap
    window = _commits_by_path(_in_window(counted, smap.snapshot_date, gate["window_months"]))
    users: dict[str, list] = defaultdict(list)
    for link in smap.production_links():
        users[link.dst].append(link)
    candidates = sorted(production)
    if not candidates:
        return []
    user_count = {p: len({lk.src for lk in users[f"F:{p}"]}) for p in candidates}
    change_count = {p: len(window.get(p, ())) for p in candidates}
    top_users = max(1, _top_threshold(list(user_count.values()), gate["top_share_direct_users"]))
    top_changes = max(1, _top_threshold(list(change_count.values()), gate["top_share_changes"]))

    rows = []
    for path in candidates:
        if user_count[path] < top_users or change_count[path] < top_changes:
            continue
        file_id = f"F:{path}"
        evidence = _Builder(smap)
        refs = sorted(
            (r for lk in users[file_id] for r in lk.refs),
            key=lambda r: (r.get("path") or "", r.get("start_line") or 0),
        )
        for ref in refs[: ctx.max_lines]:
            evidence.add(
                "direct user", ref["path"], ref["start_line"], ref["end_line"], ref.get("blob_sha")
            )
        _commit_evidence(evidence, "changes", window.get(path, set()), max_commits)
        facts = [
            Fact(key="direct_users", value=user_count[path], unit="files", source="stage3.edges"),
            Fact(
                key="changes_12m", value=change_count[path], unit="changes", source="stage1.history"
            ),
        ]
        row = ctx.finding(
            "shaky_foundation",
            None,
            [Target(node_id=file_id, role="file")],
            facts,
            evidence,
            {file_id},
        )
        if row:
            rows.append(row)
    return rows


def _partners(
    ctx: _Context, gate: dict, production: dict, counted: Sequence[Change], max_commits: int
) -> list[dict]:
    smap = ctx.smap
    window = _in_window(counted, smap.snapshot_date, gate["window_months"])
    by_commit: dict[str, list[str]] = defaultdict(list)
    for c in window:
        by_commit[c.sha].append(c.path)
    module_of = {p: f.module for p, f in production.items() if f.module}
    linked = {
        frozenset((lk.src.removeprefix("F:"), lk.dst.removeprefix("F:")))
        for lk in smap.links
        if lk.src != lk.dst
    }
    partners = hidden_partners(
        sorted((sha, sorted(set(paths))) for sha, paths in by_commit.items()),
        module_of,
        linked,
        gate,
    )
    rows = []
    for p in partners:
        evidence = _Builder(smap)
        for path in (p.a, p.b):
            evidence.whole_file("partner file", f"F:{path}")
        _commit_evidence(evidence, "shared commits", set(p.shared_commits), max_commits)
        facts = [
            Fact(
                key="shared_commits",
                value=len(p.shared_commits),
                unit="commits",
                source="stage1.history",
            ),
            Fact(key="shared_share", value=p.share, source="stage1.history"),
            Fact(key="changes_a", value=p.changes_a, unit="changes", source="stage1.history"),
            Fact(key="changes_b", value=p.changes_b, unit="changes", source="stage1.history"),
        ]
        targets = [
            Target(node_id=f"F:{p.a}", role="partner"),
            Target(node_id=f"F:{p.b}", role="partner"),
        ]
        row = ctx.finding(
            "hidden_partners", None, targets, facts, evidence, {f"F:{p.a}", f"F:{p.b}"}
        )
        if row:
            rows.append(row)
    return rows


def _large_complex(
    ctx: _Context, gate: dict, production: dict, counted: Sequence[Change]
) -> list[dict]:
    smap = ctx.smap
    window = _commits_by_path(_in_window(counted, smap.snapshot_date, gate["window_months"]))
    scored = []
    for path, f in production.items():
        changed = len(window.get(path, ()))
        functions = smap.functions.get(f.blob_sha or "", [])
        branches = sum(fn.branch_count for fn in functions)
        if changed >= gate["min_non_bot_changes"] and branches > 0:
            scored.append((changed * branches, path, changed, branches, functions))
    scored.sort(key=lambda s: (-s[0], s[1]))

    rows = []
    for score, path, changed, branches, functions in scored[: int(gate["max_findings"])]:
        f = production[path]
        top = sorted(functions, key=lambda fn: (-fn.branch_count, fn.start_line, fn.name))[:2]
        evidence = _Builder(smap)
        for fn in top:
            evidence.add("complex function", f.path, fn.start_line, fn.end_line, f.blob_sha)
        described = _join([f"`{fn.name}` (lines {fn.start_line}–{fn.end_line})" for fn in top])
        facts = [
            Fact(key="changes_12m", value=changed, unit="changes", source="stage1.history"),
            Fact(key="branches", value=branches, unit="branches", source="stage2.functions"),
            Fact(key="score", value=score, source="stage5.findings"),
            Fact(key="top_functions", value=described, source="stage2.functions"),
            Fact(key="lines", value=f.loc, unit="lines", source="stage3.nodes"),
        ]
        row = ctx.finding(
            "large_complex_changed",
            None,
            [Target(node_id=f.id, role="file")],
            facts,
            evidence,
            {f.id},
        )
        if row:
            rows.append(row)
    return rows


def _hotspots(
    smap: SnapshotMap,
    settings: dict[str, Any],
    production: dict,
    changes: Sequence[Change],
    counted: Sequence[Change],
) -> list[dict[str, Any]]:
    first_seen: dict[str, date] = {}
    for c in changes:
        day = c.when.date()
        if c.path not in first_seen or day < first_seen[c.path]:
            first_seen[c.path] = day
    end = smap.snapshot_date - timedelta(days=1)  # the snapshot is the last commit before it
    per_commit = {(c.path, c.sha, c.when.date()) for c in counted if c.path in production}
    found = emerging_hotspots(
        sorted((path, day) for path, _, day in per_commit), end, first_seen, settings
    )
    return [
        {
            "repo": smap.repo,
            "snapshot_sha": smap.sha,
            "node_id": f"F:{h.path}",
            "path": production[h.path].path,
            "recent": h.recent,
            "prior": round(h.prior, 6),
            "z": h.z,
        }
        for h in found
    ]
