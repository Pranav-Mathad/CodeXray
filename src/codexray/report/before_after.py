"""`before_after.json`: the sponsor date against END, and every structural change between
them with a label and its evidence (spec.md §10.2, §12).

**The grid.** `module_order` holds every module that exists at either date once, in one
order computed from the link weights of both dates added together (spec.md §9.5, §10.4),
so switching dates changes colours only. `cells` holds every module pair with links at
either date; the `after` counts are those of the edges of `map.json`.

**The changes**, in this order: one layout change per snapshot interval whose set of
modules differs (oldest first), each commit in `structural_events` after the sponsor date
(oldest first), modules added and modules removed (by the interval they appear or go in,
then by id), links added and links removed (most link lines first, at most
`max_link_changes` of each kind). A new link cites the link lines its tag rests on: those
that count toward "expected and found", or, when it is "found but not expected", those
that count against.

**The labels** (spec.md §12.3). The bases are tried in order and the first that holds
wins; a change with none is "no stated intent", never anything worse:

1. same code, old layout (`analyze.drift`): the interval is a reorganisation; for a
   commit, its interval is one and it moved at least `min_files_moved` renamed files to
   another module; for a module, at least `most_share` of its files at its first
   snapshot existed at the snapshot before (for a removed module, of its files at its
   last snapshot still exist at the next); for a new link, at least `most_share` of its
   link lines join two files that both existed at the sponsor date by id and that, under
   the sponsor date's layout, sit in one module or in two modules already linked then
   ("expected and found"; a link line with an end file that did not exist then counts
   against); for a removed link, link lines at END between two files that both existed
   at the sponsor date by id still join the pair under that layout (renamed by a change
   of layout, not removed). A file placed in an old module by its folder never counts
   for a link label: its code did not exist at the earlier date, so nothing recorded
   says it was expected;
2. a commit flagged by Stage 1 as planned restructuring: in the interval; for a commit,
   the commit itself; for a module or a link, one that changed at least
   `min_changed_share` of the module's files or of the files the link lines are in;
3. a decision document at END (`decision_documents` globs) added after the sponsor date
   whose text names the full folder path of the module (for a link, of both modules;
   for an interval, of a module added or removed in it), or the commit's pull-request
   number or id;
4. the stated goal of the pull request is not evaluated here.
"""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime
from fnmatch import fnmatchcase
from pathlib import Path
from typing import Any

import duckdb

from codexray.analyze import drift
from codexray.analyze.grain import module_order as order_modules
from codexray.analyze.snapshot import SnapshotMap, load_snapshot
from codexray.core import contracts as c
from codexray.core.contracts import Decision
from codexray.model.rollup import load_tree
from codexray.report.assemble import Snapshot, short_names
from codexray.report.bundle import module_counts
from codexray.repository import git

Pair = tuple[str, str]
BASIS_ORDER = ("same_code_old_layout", "restructuring_commit", "decision_document")
MEASURE_NAMES = {
    "exceptions_per_kloc": "exceptions per 1,000 lines",
    "cross_module_links": "links between modules",
}
REMOVED_TAGS = ("renamed by a change of layout", "expected but missing", "code no longer there")


@dataclass(frozen=True)
class Interval:
    older: Snapshot
    newer: Snapshot
    remeasure: drift.Remeasure
    added: tuple[str, ...]  # modules present at `newer` and not at `older`
    removed: tuple[str, ...]


@dataclass(frozen=True)
class Commit:
    sha: str
    when: datetime
    files: int
    renames: int
    subject: str
    label: str | None  # Stage 1 planned-restructuring label
    pr: int | None


@dataclass(frozen=True)
class Document:
    path: str
    blob_sha: str
    added_sha: str
    added: str  # date
    lines: tuple[str, ...]


@dataclass
class BeforeAfter:
    """The file, and what the report prints and states about it."""

    file: c.BeforeAfterFile
    limits: list[str]
    intervals: list[Interval]
    document_matches: int
    documents: int
    end_placement: drift.Placement | None = None
    link_totals: dict[str, Counter[str]] = field(default_factory=dict)
    listed: Counter[str] = field(default_factory=Counter)


def build_before_after(
    con: duckdb.DuckDBPyConnection,
    repo: str,
    all_snapshots: Sequence[Snapshot],
    end: Snapshot,
    the_map: c.MapFile,
    adoption_date: str | None,
    decisions: Sequence[Decision],
    settings: Mapping[str, Any],
    blob_paths: dict[str, str],
    clone_dir: Path,
) -> BeforeAfter:
    """`before_after.json` for the sponsor date against END.

    `blob_paths` says under which path each cited blob is shown; evidence lines whose blob
    another path already claims are left out, as in `map.json`.
    """
    cfg = settings["report"]["before_after"]
    before = next((s for s in all_snapshots if s.role == "sponsor_date"), all_snapshots[0])
    span = [s for s in all_snapshots if before.date <= s.date <= end.date]
    maps = {
        s.sha: load_snapshot(con, repo, s.sha, date.fromisoformat(s.date), s.role,
                             settings["analyze"])
        for s in span
    }  # fmt: skip
    first, last = maps[before.sha], maps[end.sha]

    # The grid on one order for both dates.
    now = {(e.src, e.dst): e.count for e in the_map.edges}
    then = module_counts(con, repo, before.sha, load_tree(con, repo, before.sha))
    modules_after = {n.id for n in the_map.nodes if n.level == "module"}
    modules_before = set(first.modules)
    weights: dict[Pair, int] = defaultdict(int)
    for counts in (then, now):
        for pair, n in counts.items():
            weights[pair] += n
    for module in modules_before | modules_after:
        weights.setdefault((module, module), 0)  # modules without links still get a place
    order = order_modules(dict(weights))
    cells = [
        c.CellChange(src=a, dst=b, before=then.get((a, b), 0), after=now.get((a, b), 0))
        for a, b in sorted(set(now) | set(then))
    ]
    every = set(order).union(*(smap.modules for smap in maps.values()))
    names = short_names(sorted(every))

    # Same code, old layout, for every interval; and END under the sponsor date's layout.
    intervals: list[Interval] = []
    previous = None
    for older, newer in zip(span, span[1:], strict=False):
        result, _relaid = drift.remeasure(
            maps[older.sha], maps[newer.sha], decisions, cfg, older_measure=previous
        )
        previous = result.new_layout
        a, b = set(maps[older.sha].modules), set(maps[newer.sha].modules)
        intervals.append(Interval(older, newer, result, tuple(sorted(b - a)), tuple(sorted(a - b))))
    end_old, end_placement = drift.under_layout(last, first)

    when = _commit_dates(con, repo, [s.sha for s in span])
    events = _commits(con, repo, when[before.sha], when[end.sha], structural=True)
    planned = _commits(con, repo, when[before.sha], when[end.sha], structural=False)
    touched = _changed_files(con, repo, sorted({k.sha for k in events} | {k.sha for k in planned}))
    renamed = _renamed_files(con, repo, sorted(k.sha for k in events))
    documents = _documents(con, repo, end, when[before.sha], cfg, clone_dir, blob_paths)

    def interval_of(moment: datetime) -> Interval | None:
        for interval in intervals:
            if when[interval.older.sha] < moment <= when[interval.newer.sha]:
                return interval
        return None

    def planned_in(interval: Interval) -> list[Commit]:
        return [k for k in planned if interval_of(k.when) is interval]

    def planned_covering(files: set[str], scope: Sequence[Commit]) -> Commit | None:
        """The first planned-restructuring commit that changed enough of `files`."""
        if not files:
            return None
        for commit in scope:
            share = len(files & touched.get(commit.sha, set())) / len(files)
            if share >= float(cfg["min_changed_share"]):
                return commit
        return None

    matches = 0
    out: list[tuple[tuple, c.StructuralChange]] = []

    def add(key: tuple, change_id: str, kind: str, title: str, held: Mapping[str, bool],
            evidence: Sequence[Mapping[str, Any]]) -> None:  # fmt: skip
        basis = next((b for b in BASIS_ORDER if held.get(b)), None)
        records = [
            c.Evidence.model_validate({**record, "id": f"E{i}"})
            for i, record in enumerate(evidence, 1)
        ]
        out.append(
            (
                key,
                c.StructuralChange(
                    id=change_id,
                    title=title,
                    kind=kind,
                    label="planned" if basis else "no_stated_intent",
                    basis=basis,
                    source="computed",
                    evidence=records,
                ),
            )
        )

    # 1. One layout change per interval whose set of modules differs.
    for n, interval in enumerate(intervals):
        if not interval.added and not interval.removed:
            continue
        older, newer = interval.older, interval.newer
        commits_here = [k for k in events if interval_of(k.when) is interval]
        flagged = planned_in(interval)
        doc = _naming(documents, [_folder(m, maps) for m in (*interval.added, *interval.removed)],
                      any_of=True)  # fmt: skip
        matches += doc is not None
        evidence = [
            _commit_record(repo, newer.sha, older.sha,
                           f"snapshot at {older.date}, {len(maps[older.sha].modules)} modules"),
            _commit_record(repo, newer.sha, newer.sha,
                           f"snapshot at {newer.date}, {len(maps[newer.sha].modules)} modules"),
        ]  # fmt: skip
        for commit in commits_here:
            evidence.append(_commit_record(repo, newer.sha, commit.sha, _event_role(commit)))
        for commit in flagged:
            if commit.sha not in {k.sha for k in commits_here}:
                evidence.append(
                    _commit_record(repo, newer.sha, commit.sha,
                                   f"commit flagged as planned restructuring ({commit.label})")
                )  # fmt: skip
        evidence += _document_records(repo, end.sha, doc)
        add(
            (0, n),
            f"layout/{older.date}..{newer.date}",
            "restructuring",
            _layout_title(interval, maps, cfg),
            {
                "same_code_old_layout": interval.remeasure.reorganisation,
                "restructuring_commit": bool(flagged),
                "decision_document": doc is not None,
            },
            evidence,
        )

    # 2. Each structural-event commit after the sponsor date.
    for n, commit in enumerate(events):
        interval = interval_of(commit.when)
        moved = 0
        if interval is not None:
            older_files = maps[interval.older.sha].files
            newer_files = maps[interval.newer.sha].files
            for file_id in renamed.get(commit.sha, ()):
                a, b = older_files.get(file_id), newer_files.get(file_id)
                if a is not None and b is not None and a.module != b.module:
                    moved += 1
        doc = _naming_commit(documents, commit, int(cfg["commit_id_chars"]))
        matches += doc is not None
        title = f"{commit.subject}: {_count(commit.files, 'file')} changed, " + (
            f"{commit.renames:,} of them renamed, {moved:,} of those into another module"
            if commit.renames
            else "none renamed"
        )
        if interval is not None:
            title += f" (between the snapshots of {interval.older.date} and {interval.newer.date})"
        title += "."
        role = _event_role(commit)
        add(
            (1, n),
            f"restructuring/{commit.sha}",
            "restructuring",
            title,
            {
                "same_code_old_layout": bool(
                    interval and interval.remeasure.reorganisation
                    and moved >= int(cfg["min_files_moved"])
                ),
                "restructuring_commit": commit.label is not None,
                "decision_document": doc is not None,
            },
            [
                _commit_record(repo, (interval.newer if interval else end).sha, commit.sha, role),
                *_document_records(repo, end.sha, doc),
            ],
        )  # fmt: skip

    # 3. Modules added and removed, in the interval they appear or go in.
    most = float(cfg["most_share"])
    for module in sorted(modules_after - modules_before):
        n, interval = _last(intervals, lambda i, m=module: m in i.added)
        older, newer = maps[interval.older.sha], maps[interval.newer.sha]
        files = {f.id for f in newer.files.values() if f.module == module}
        known = [older.files[f].module for f in sorted(files) if f in older.files]
        source = _most_common(known)
        title = (
            f"{names[module]} appears between {interval.older.date} and {interval.newer.date} "
            f"with {_count(len(files), 'file')}; "
            + (
                f"{len(known):,} of them already existed at {interval.older.date}, "
                f"{known.count(source):,} in {names.get(source, _plain(source))}."
                if known
                else f"none of them existed at {interval.older.date}."
            )
        )
        commit = planned_covering(files, planned_in(interval))
        doc = _naming(documents, [_folder(module, maps)])
        matches += doc is not None
        add(
            (2, n, module),
            f"module_added/{module}",
            "module_added",
            title,
            {
                "same_code_old_layout": bool(files) and len(known) / len(files) >= most,
                "restructuring_commit": commit is not None,
                "decision_document": doc is not None,
            },
            _module_records(repo, interval, commit, f"{names[module]} is not there",
                            f"{names[module]} is there")
            + _document_records(repo, end.sha, doc),
        )  # fmt: skip
    for module in sorted(modules_before - modules_after):
        n, interval = _last(intervals, lambda i, m=module: m in i.removed)
        older, newer = maps[interval.older.sha], maps[interval.newer.sha]
        files = {f.id for f in older.files.values() if f.module == module}
        kept = [newer.files[f].module for f in sorted(files) if f in newer.files]
        target = _most_common(kept)
        title = (
            f"{names[module]} is gone between {interval.older.date} and {interval.newer.date}. "
            f"It had {_count(len(files), 'file')} at {interval.older.date}; "
            + (
                f"{len(kept):,} of them still {'exists' if len(kept) == 1 else 'exist'} at "
                f"{interval.newer.date}, "
                f"{kept.count(target):,} in {names.get(target, _plain(target))}."
                if kept
                else f"none of them exist at {interval.newer.date}."
            )
        )
        commit = planned_covering(files, planned_in(interval))
        doc = _naming(documents, [_folder(module, maps)])
        matches += doc is not None
        add(
            (3, n, module),
            f"module_removed/{module}",
            "module_removed",
            title,
            {
                "same_code_old_layout": bool(files) and len(kept) / len(files) >= most,
                "restructuring_commit": commit is not None,
                "decision_document": doc is not None,
            },
            _module_records(repo, interval, commit, f"{names[module]} is there",
                            f"{names[module]} is not there")
            + _document_records(repo, end.sha, doc),
        )  # fmt: skip

    # 4. Links added and removed between the two dates. Their labels count only link lines
    # between files that existed at the sponsor date by id: a file placed by folder is code
    # that did not exist then, so the older layout says nothing about what was expected.
    end_links = _pair_links(last)
    existed = set(first.files)
    old_weights = {
        pair: sum(k.count for k in ks if k.src in existed and k.dst in existed)
        for pair, ks in _pair_links(end_old).items()
    }
    before_links = _pair_links(first)
    old_modules_at_end = {f.module for f in end_old.files.values()}
    edge_refs = {(e.src, e.dst): e.refs for e in the_map.edges}
    keep_refs = int(cfg["max_link_evidence"])
    link_totals: dict[str, Counter[str]] = {"link_added": Counter(), "link_removed": Counter()}
    candidates: dict[str, list[tuple[tuple, Any]]] = {"link_added": [], "link_removed": []}

    for cell in cells:
        pair = (cell.src, cell.dst)
        a, b = names[cell.src], names[cell.dst]
        if cell.before == 0 and cell.after > 0:
            links = end_links.get(pair, [])
            total = sum(k.count for k in links)
            toward: list[Any] = []
            against: list[Any] = []
            for k in links:
                held_then = (
                    k.src in existed
                    and k.dst in existed
                    and _expected(first.files[k.src].module, first.files[k.dst].module, then)
                )
                (toward if held_then else against).append(k)
            known = sum(k.count for k in toward)
            share = known / total if total else 0.0
            expected = total > 0 and share >= most
            tag = "expected and found" if expected else "found but not expected"
            title = (
                f"{a} uses {b} at {end.date} through {_count(cell.after, 'link line')}, "
                f"and did not at {before.date}. {tag.capitalize()}: {known:,} of "
                f"{_count(total, 'link line')} join files that already existed at "
                f"{before.date} and were already linked, or in one module, under that layout."
            )
            commit = planned_covering({k.src for k in links}, planned)
            doc = _naming(documents, [_folder(cell.src, maps), _folder(cell.dst, maps)])
            matches += doc is not None
            # Cite the link lines the tag rests on: those that count toward it when
            # expected, those that count against it otherwise.
            evidence = (
                _link_refs(toward if expected else against, keep_refs, blob_paths, end.date)
                or [
                    {**ref.model_dump(mode="json"), "role": f"link line at {end.date}: {ref.role}"}
                    for ref in edge_refs.get(pair, [])[:keep_refs]
                ]
                or [_commit_record(repo, end.sha, end.sha, f"snapshot at {end.date}")]
            )
            if commit is not None:
                evidence.append(_commit_record(repo, end.sha, commit.sha, _event_role(commit)))
            evidence += _document_records(repo, end.sha, doc)
            held = {
                "same_code_old_layout": expected,
                "restructuring_commit": commit is not None,
                "decision_document": doc is not None,
            }
            link_totals["link_added"][tag] += 1
            candidates["link_added"].append(
                ((-cell.after, cell.src, cell.dst), (pair, title, held, evidence))
            )
        elif cell.before > 0 and cell.after == 0:
            still = old_weights.get(pair, 0)
            present = cell.src in old_modules_at_end and cell.dst in old_modules_at_end
            if still:
                tag = "renamed by a change of layout"
                detail = (
                    f"Not removed: under the {before.date} layout the code at {end.date} still "
                    f"links them through {_count(still, 'link line')} between files that "
                    f"already existed at {before.date}, so the change of layout renamed the link."
                )
            elif present:
                tag = "expected but missing"
                detail = (
                    f"Expected but missing: code of both modules is still there at {end.date}, "
                    f"and no link joins them at {end.date}, nor, under the {before.date} "
                    f"layout, between files that already existed at {before.date}."
                )
            else:
                tag = "code no longer there"
                gone = [m for m in pair if m not in old_modules_at_end]
                detail = (
                    f"No file of {' or '.join(names[m] for m in gone)} at {before.date} is "
                    f"still there at {end.date}."
                )
            title = (
                f"{a} used {b} at {before.date} through {_count(cell.before, 'link line')}, "
                f"and does not at {end.date}. {detail}"
            )
            links = before_links.get(pair, [])
            commit = planned_covering({k.src for k in links}, planned)
            doc = _naming(documents, [_folder(cell.src, maps), _folder(cell.dst, maps)])
            matches += doc is not None
            evidence = _link_refs(links, keep_refs, blob_paths, before.date)
            evidence += [
                _commit_record(repo, before.sha, before.sha,
                               f"snapshot at {before.date}, where {a} uses {b}"),
                _commit_record(repo, end.sha, end.sha,
                               f"snapshot at {end.date}, where {a} does not use {b}"),
            ]  # fmt: skip
            if commit is not None:
                evidence.append(_commit_record(repo, end.sha, commit.sha, _event_role(commit)))
            evidence += _document_records(repo, end.sha, doc)
            held = {
                "same_code_old_layout": bool(still),
                "restructuring_commit": commit is not None,
                "decision_document": doc is not None,
            }
            link_totals["link_removed"][tag] += 1
            candidates["link_removed"].append(
                ((-cell.before, cell.src, cell.dst), (pair, title, held, evidence))
            )

    listed: Counter[str] = Counter()
    for rank, kind in enumerate(("link_added", "link_removed"), 4):
        kept = sorted(candidates[kind], key=lambda item: item[0])[: int(cfg["max_link_changes"])]
        for n, (_key, (pair, title, held, evidence)) in enumerate(kept):
            add((rank, n), f"{kind}/{pair[0]}->{pair[1]}", kind, title, held, evidence)
        listed[kind] = len(kept)

    changes = [change for _key, change in sorted(out, key=lambda item: item[0])]

    date_of = {s.sha: s.date for s in all_snapshots}
    series: dict[str, dict[str, float]] = defaultdict(dict)
    for sha, name, value in con.execute(
        "SELECT snapshot_sha, name, value FROM yardsticks WHERE repo = ? ORDER BY name", [repo]
    ).fetchall():
        if sha in date_of:
            series[name][date_of[sha]] = float(value)
    file = c.BeforeAfterFile(
        before=c.SnapshotRef(date=before.date, sha=before.sha, role=before.role),
        after=c.SnapshotRef(date=end.date, sha=end.sha, role=end.role),
        adoption_date=adoption_date,
        module_order=order,
        cells=cells,
        changes=changes,
        yardsticks=[
            c.YardstickSeries(
                name=name,
                series=[c.TrendPoint(snapshot_date=d, value=v) for d, v in sorted(points.items())],
            )
            for name, points in sorted(series.items())
        ],
    )
    result = BeforeAfter(
        file=file,
        limits=[],
        intervals=intervals,
        document_matches=matches,
        documents=len(documents),
        end_placement=end_placement,
        link_totals=link_totals,
        listed=listed,
    )
    result.limits = _limits(result, before, end, cfg)
    return result


def summary(result: BeforeAfter) -> str:
    """What the command prints: the changes by kind, label and basis, and the measurements."""
    counts = Counter((ch.kind, ch.label, ch.basis or "-") for ch in result.file.changes)
    lines = [
        f"before and after: {len(result.file.changes)} changes listed, "
        f"{len(result.file.module_order)} modules on one order, {len(result.file.cells)} cells; "
        + ", ".join(f"{k} {lab} {b} {n}" for (k, lab, b), n in sorted(counts.items()))
    ]
    for kind, tags in sorted(result.link_totals.items()):
        lines.append(
            f"  {kind}: "
            + ", ".join(f"{t} {n}" for t, n in sorted(tags.items()))
            + f"; {result.listed[kind]} listed"
        )
    lines.append(
        f"  decision documents: {result.documents} dated after the sponsor date, "
        f"{result.document_matches} changes matched"
    )
    if result.end_placement:
        p = result.end_placement
        lines.append(
            f"  END under the sponsor-date layout: {p.by_id} files by id, {p.by_folder} by "
            f"folder, {p.kept} kept"
        )
    for i in result.intervals:
        r, p = i.remeasure, i.remeasure.placement
        lines.append(
            f"  {i.older.date}..{i.newer.date}: +{len(i.added)} -{len(i.removed)} modules; "
            f"exceptions/kloc {r.older.exceptions_per_kloc:.6f} -> "
            f"{r.new_layout.exceptions_per_kloc:.6f} (old layout "
            f"{r.old_layout.exceptions_per_kloc:.6f}); cross-module links "
            f"{r.older.cross_module_links} -> {r.new_layout.cross_module_links} (old layout "
            f"{r.old_layout.cross_module_links}); gone {r.gone}; reorganisation "
            f"{r.reorganisation}; placed {p.by_id} by id, {p.by_folder} by folder, {p.kept} kept"
        )
    return "\n".join(lines)


# --- Reading the tables ------------------------------------------------------------


def _commit_dates(con: duckdb.DuckDBPyConnection, repo: str, shas: Sequence[str]) -> dict:
    rows = con.execute(
        "SELECT sha, committer_date FROM commits WHERE repo = ? "
        "AND sha IN (SELECT unnest(?::VARCHAR[]))",
        [repo, list(shas)],
    ).fetchall()
    return {sha: moment for sha, moment in rows}


def _commits(
    con: duckdb.DuckDBPyConnection, repo: str, after: datetime, upto: datetime, *, structural: bool
) -> list[Commit]:
    """Structural-event commits, or commits flagged as planned restructuring, landed after
    `after` and up to `upto`, oldest first."""
    if structural:
        sql = (
            "SELECT s.sha, c.committer_date, s.files, s.renames, s.subject, "
            "c.restructuring_label, c.pr_number FROM structural_events s "
            "JOIN commits c ON c.repo = s.repo AND c.sha = s.sha "
            "WHERE s.repo = ? AND c.committer_date > ? AND c.committer_date <= ? "
            "ORDER BY c.committer_date, s.sha"
        )
    else:
        sql = (
            "SELECT c.sha, c.committer_date, c.files_changed, 0, '', c.restructuring_label, "
            "c.pr_number FROM commits c WHERE c.repo = ? AND c.restructuring_label IS NOT NULL "
            "AND c.committer_date > ? AND c.committer_date <= ? ORDER BY c.committer_date, c.sha"
        )
    return [
        Commit(sha, moment, int(files), int(renames), subject, label, pr)
        for sha, moment, files, renames, subject, label, pr in con.execute(
            sql, [repo, after, upto]
        ).fetchall()
    ]


def _file_ids(path: str, old_path: str | None, canonical: str) -> set[str]:
    """The file ids one changed path can have at a snapshot (spec.md §7.1: the path at END;
    a file deleted before END keeps the path it had)."""
    if canonical != "<deleted>":
        return {f"F:{canonical}"}
    return {f"F:{p}" for p in (path, old_path) if p}


def _changed_files(con: duckdb.DuckDBPyConnection, repo: str, shas: Sequence[str]) -> dict:
    out: dict[str, set[str]] = defaultdict(set)
    for sha, path, old_path, canonical in con.execute(
        "SELECT sha, path, old_path, canonical_path FROM file_changes WHERE repo = ? "
        "AND sha IN (SELECT unnest(?::VARCHAR[])) ORDER BY sha, path",
        [repo, list(shas)],
    ).fetchall():
        out[sha] |= _file_ids(path, old_path, canonical)
    return dict(out)


def _renamed_files(con: duckdb.DuckDBPyConnection, repo: str, shas: Sequence[str]) -> dict:
    out: dict[str, list[str]] = defaultdict(list)
    for sha, canonical in con.execute(
        "SELECT sha, canonical_path FROM file_changes WHERE repo = ? "
        "AND status LIKE 'R%' AND sha IN (SELECT unnest(?::VARCHAR[])) ORDER BY sha, path",
        [repo, list(shas)],
    ).fetchall():
        if canonical != "<deleted>":
            out[sha].append(f"F:{canonical}")
    return dict(out)


def _documents(
    con: duckdb.DuckDBPyConnection,
    repo: str,
    end: Snapshot,
    after: datetime,
    cfg: Mapping[str, Any],
    clone_dir: Path,
    blob_paths: dict[str, str],
) -> list[Document]:
    """Decision documents at END added after `after`, oldest first, with their text."""
    globs = list(cfg["decision_documents"])
    files = {
        path: blob
        for path, blob in con.execute(
            "SELECT path, blob_sha FROM snapshot_files WHERE repo = ? AND snapshot_sha = ? "
            "ORDER BY path",
            [repo, end.sha],
        ).fetchall()
        if any(fnmatchcase(path, glob) for glob in globs)
    }
    if not files:
        return []
    added: dict[str, tuple[str, datetime]] = {}
    for path, sha, moment in con.execute(
        "SELECT f.canonical_path, c.sha, c.committer_date FROM file_changes f "
        "JOIN commits c ON c.repo = f.repo AND c.sha = f.sha "
        "WHERE f.repo = ? AND f.status = 'A' AND f.canonical_path IN (SELECT unnest(?::VARCHAR[])) "
        "ORDER BY f.canonical_path, c.committer_date, c.sha",
        [repo, sorted(files)],
    ).fetchall():
        added.setdefault(path, (sha, moment))
    dated = {p: added[p] for p in sorted(files) if p in added and added[p][1] > after}
    texts: dict[str, str] = {}
    for item in git.cat_file(clone_dir, sorted({files[p] for p in dated})):
        try:
            texts[item.object_id] = (item.content or b"").decode("utf-8")
        except UnicodeDecodeError:
            continue
    out = []
    for path, (sha, moment) in dated.items():
        blob = files[path]
        if blob not in texts or blob_paths.setdefault(blob, path) != path:
            continue  # unreadable, or the blob is shown under another path
        out.append(Document(path, blob, sha, moment.date().isoformat(),
                            tuple(texts[blob].splitlines())))  # fmt: skip
    return sorted(out, key=lambda d: (d.added, d.path))


# --- Matching decision documents ---------------------------------------------------


def _folder(module: str, maps: Mapping[str, SnapshotMap]) -> str | None:
    """The full folder path of a module that is one folder, else None."""
    for smap in maps.values():
        path = smap.modules.get(module)
        if path is not None:
            return path if path and module == f"M:{path}" else None
    return None


def _path_pattern(path: str) -> re.Pattern[str]:
    # The whole folder path, ending at a folder boundary: not inside a longer name.
    return re.compile(
        r"(?<![A-Za-z0-9_\-])" + re.escape(path) + r"(?![A-Za-z0-9_\-]|\.[A-Za-z0-9_])"
    )


def _find(document: Document, pattern: re.Pattern[str]) -> int | None:
    for number, line in enumerate(document.lines, 1):
        if pattern.search(line):
            return number
    return None


def _naming(
    documents: Sequence[Document], folders: Sequence[str | None], *, any_of: bool = False
) -> tuple[Document, list[tuple[str, int]]] | None:
    """The first document that names every folder (with `any_of`, at least one), and the
    first line naming each. A module that is not one folder cannot be named."""
    wanted = [f for f in folders if f]
    if not wanted or (not any_of and len(wanted) < len(folders)):
        return None
    patterns = {folder: _path_pattern(folder) for folder in sorted(set(wanted))}
    for document in documents:
        found = {f: _find(document, p) for f, p in patterns.items()}
        hits = [(f, line) for f, line in found.items() if line is not None]
        if hits and (any_of or len(hits) == len(patterns)):
            return document, hits
    return None


def _naming_commit(
    documents: Sequence[Document], commit: Commit, chars: int
) -> tuple[Document, list[tuple[str, int]]] | None:
    patterns = [(f"commit {commit.sha[:chars]}",
                 re.compile(r"(?<![0-9a-fA-F])" + re.escape(commit.sha[:chars])))]  # fmt: skip
    if commit.pr is not None:
        patterns.insert(0, (f"#{commit.pr}", re.compile(rf"(?<![\w&])#{commit.pr}(?![0-9])")))
    for document in documents:
        for name, pattern in patterns:
            line = _find(document, pattern)
            if line is not None:
                return document, [(name, line)]
    return None


# --- Evidence ----------------------------------------------------------------------


def _commit_record(repo: str, snapshot_sha: str, sha: str, role: str) -> dict[str, Any]:
    return {"repo": repo, "snapshot_sha": snapshot_sha, "kind": "commits", "commits": [sha],
            "role": role}  # fmt: skip


def _event_role(commit: Commit) -> str:
    text = f"commit of {commit.when.date().isoformat()} that changed {_count(commit.files, 'file')}"
    if commit.renames:
        text += f", {commit.renames:,} renamed"
    if commit.label:
        text += f"; flagged as planned restructuring ({commit.label})"
    return text


def _document_records(
    repo: str, end_sha: str, match: tuple[Document, list[tuple[str, int]]] | None
) -> list[dict[str, Any]]:
    if match is None:
        return []
    document, hits = match
    records: list[dict[str, Any]] = [
        {
            "repo": repo,
            "snapshot_sha": end_sha,
            "kind": "lines",
            "path": document.path,
            "start_line": line,
            "end_line": line,
            "blob_sha": document.blob_sha,
            "role": f"decision document added {document.added}, names {name}",
        }
        for name, line in hits
    ]
    records.append(_commit_record(repo, end_sha, document.added_sha,
                                  "commit that added the decision document"))  # fmt: skip
    return records


def _module_records(
    repo: str, interval: Interval, commit: Commit | None, at_older: str, at_newer: str
) -> list[dict[str, Any]]:
    older, newer = interval.older, interval.newer
    records = [
        _commit_record(repo, newer.sha, older.sha, f"snapshot at {older.date}, where {at_older}"),
        _commit_record(repo, newer.sha, newer.sha, f"snapshot at {newer.date}, where {at_newer}"),
    ]
    if commit is not None:
        records.append(_commit_record(repo, newer.sha, commit.sha, _event_role(commit)))
    return records


def _link_refs(
    links: Sequence[Any], keep: int, blob_paths: dict[str, str], when: str
) -> list[dict[str, Any]]:
    """Up to `keep` link lines of `links` at the snapshot of `when`, skipping blobs shown
    under another path."""
    out: list[dict[str, Any]] = []
    refs = [
        r for link in links for r in link.refs if r.get("kind") == "lines" and r.get("blob_sha")
    ]
    for ref in sorted(refs, key=lambda r: (r["path"], r["start_line"], r["end_line"])):
        if len(out) >= keep:
            break
        if blob_paths.setdefault(ref["blob_sha"], ref["path"]) != ref["path"]:
            continue
        record = {k: v for k, v in ref.items() if k != "id"}
        record["role"] = f"link line at {when}: {ref.get('role', 'link')}"
        out.append(record)
    return out


# --- Helpers -----------------------------------------------------------------------


def _pair_links(smap: SnapshotMap) -> dict[Pair, list[Any]]:
    """Production links of `smap` between different modules, by module pair."""
    out: dict[Pair, list[Any]] = defaultdict(list)
    for link in smap.production_links():
        a, b = smap.files[link.src].module, smap.files[link.dst].module
        if a and b and a != b:
            out[(a, b)].append(link)
    return dict(out)


def _expected(a: str | None, b: str | None, then: Mapping[Pair, int]) -> bool:
    """Whether, under the older layout, a link from module a to module b joins one module
    or two modules that were already linked then."""
    return a is not None and b is not None and (a == b or then.get((a, b), 0) > 0)


def _last(intervals: Sequence[Interval], test: Any) -> tuple[int, Interval]:
    """The latest interval that passes `test`, with its index. A module that is at END and
    not at the sponsor date appears in some interval, and one removed goes in one."""
    for n in range(len(intervals) - 1, -1, -1):
        if test(intervals[n]):
            return n, intervals[n]
    raise ValueError("no interval holds the change")


def _most_common(values: Sequence[str | None]) -> str | None:
    counts = Counter(v for v in values if v)
    return min(counts, key=lambda v: (-counts[v], v)) if counts else None


def _count(n: int, word: str) -> str:
    return f"{n:,} {word}" if n == 1 else f"{n:,} {word}s"


def _plain(module: str | None) -> str:
    return (module or "no module").removeprefix("M:")


def _percent(older: float, newer: float) -> str:
    if older == 0:
        return "from 0" if newer else "no change"
    return f"{(newer - older) / abs(older):+.1%}"


def _layout_title(interval: Interval, maps: Mapping[str, SnapshotMap], cfg: Mapping) -> str:
    older, newer, r = interval.older, interval.newer, interval.remeasure
    a, b = r.older, r.new_layout
    o = r.old_layout
    text = (
        f"From {older.date} to {newer.date} the modules went from "
        f"{len(maps[older.sha].modules)} to {len(maps[newer.sha].modules)} "
        f"({len(interval.added)} new, {len(interval.removed)} gone). "
        f"Exceptions per 1,000 lines: {a.exceptions_per_kloc:.3f} at {older.date}; at "
        f"{newer.date} {b.exceptions_per_kloc:.3f} under the new layout "
        f"({_percent(a.exceptions_per_kloc, b.exceptions_per_kloc)}) and "
        f"{o.exceptions_per_kloc:.3f} under the {older.date} layout "
        f"({_percent(a.exceptions_per_kloc, o.exceptions_per_kloc)}). "
        f"Links between modules: {a.cross_module_links:,} at {older.date}; at {newer.date} "
        f"{b.cross_module_links:,} under the new layout "
        f"({_percent(a.cross_module_links, b.cross_module_links)}) and "
        f"{o.cross_module_links:,} under the {older.date} layout "
        f"({_percent(a.cross_module_links, o.cross_module_links)}). "
    )
    gone = {name: v for name, v in r.gone.items() if v is not None}
    most = float(cfg["most_share"])
    if not gone:
        return text + (
            f"Neither measure moved by more than {float(cfg['min_change_share']):.0%}, so "
            "the old layout cannot show a reorganisation."
        )
    parts = [
        f"{'none' if v <= 0 else f'{min(v, 1.0):.0%}'} of the change in {MEASURE_NAMES[name]}"
        for name, v in gone.items()
    ]
    verb = "disappears" if len(parts) == 1 else "disappear"
    text += f"Under the old layout, {' and '.join(parts)} {verb}, so the layout change "
    rule = f"(the rule asks for at least {most:.0%} of one change)"
    if r.reorganisation:
        return text + f"is counted as a reorganisation {rule}."
    return text + f"is not counted as a reorganisation {rule}."


def _limits(result: BeforeAfter, before: Snapshot, end: Snapshot, cfg: Mapping) -> list[str]:
    added, removed = result.link_totals["link_added"], result.link_totals["link_removed"]

    def tally(counts: Counter[str], tags: Sequence[str]) -> str:
        return ", ".join(f"{counts[t]:,} {t}" for t in tags)

    n_added = sum(added[t] for t in ("expected and found", "found but not expected"))
    n_removed = sum(removed[t] for t in REMOVED_TAGS)
    return [
        "Report: the before-and-after labels do not use the stated goal of the pull request "
        "behind a change (spec.md §12.3, the fourth basis), which this run does not read; a "
        "change labelled no stated intent may still have a stated goal in its pull request.",
        f"Report: between {before.date} and {end.date}, {n_added:,} module pairs gained "
        f"their first links ({tally(added, ('expected and found', 'found but not expected'))}) "
        f"and {n_removed:,} lost all their links ({tally(removed, REMOVED_TAGS)}). "
        f"The before-and-after view lists {result.listed['link_added']:,} of the first and "
        f"{result.listed['link_removed']:,} of the second, those with the most link lines; "
        "every pair is in the grid. A first link is expected and found when at least "
        f"{float(cfg['most_share']):.0%} of its link lines join files that already existed "
        f"at {before.date} and were already linked, or in one module, under the "
        f"{before.date} layout; a link line with an end file that did not exist at "
        f"{before.date} counts against, since nothing recorded says it was expected. A lost "
        "link counts as renamed by a change of layout only through link lines between such "
        "files.",
        "Report: a layout change counts as a reorganisation when the newer snapshot, measured "
        "again with the older snapshot's modules, loses at least "
        f"{float(cfg['most_share']):.0%} of its change in exceptions per 1,000 lines or in "
        "links between modules; for this re-measurement a file that is new since the older "
        "snapshot takes the module most common among the older files in its folder, so new "
        "code is counted as part of the modules around it.",
        "Report: a decision document counts only when it was added after "
        f"{before.date} and names the module's full folder path, or the commit's pull-request "
        f"number or id; {result.document_matches:,} changes matched one of "
        f"{result.documents:,} such documents.",
    ]
