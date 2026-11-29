"""Same code, old layout (spec.md §12.3, basis 1): a newer snapshot measured again with an
older snapshot's modules.

If a change in a measure mostly disappears when the newer code is grouped the old way, the
change came from regrouping the code, not from new uses between parts: a reorganisation.

Pure functions on `SnapshotMap`s and decisions. Nothing here reads or writes a table; the
report stage calls them for the before-and-after view.

**The newer snapshot under the older layout** (`under_layout`). Each file takes a module
and a role from the older snapshot:

1. a file whose id exists in the older snapshot takes its module and role there;
2. a file that did not exist then takes the module most common among the files that did
   exist and sit in its folder at the newer snapshot. Files directly in the folder are
   asked first, then every file below the folder, then below each folder above it. The
   repository root is not asked: a file whose folders above it hold no older file is not
   placed. Ties go to the first name. Its role is the folder directly under that module's
   folder that holds it (spec.md §7.3), and, when it sits outside that folder, the role
   most common among the asked files in that module;
3. a file that cannot be placed keeps its own module and role.

**The measures** (`measure`) are those of the project yardsticks (spec.md §9.5):
exceptions to every checkable decision per 1,000 production lines, and the weight of
links between different modules.

**A reorganisation** (`remeasure`): some measure changed under the new layout by more than
`min_change_share` of its older value (from an older value of 0, any move counts), and at
least `most_share` of that change disappears under the old layout:
1 - |old layout - older| / |new layout - older|. One such measure is enough: a change in
the other that stays under the old layout is real change in the code, which the decision
series shows, and does not make the regrouping any less a regrouping.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from posixpath import dirname
from typing import Any

from codexray.analyze.checks import check_decision, per_kloc
from codexray.analyze.snapshot import FileInfo, SnapshotMap
from codexray.core.contracts import Decision

MEASURES = ("exceptions_per_kloc", "cross_module_links")


@dataclass(frozen=True)
class Placement:
    """How many files of the newer snapshot got their module by each rule."""

    by_id: int
    by_folder: int
    kept: int


@dataclass(frozen=True)
class Measure:
    exceptions_per_kloc: float
    cross_module_links: int


@dataclass(frozen=True)
class Remeasure:
    """One pair of snapshots, older and newer, measured three ways."""

    older: Measure
    new_layout: Measure
    old_layout: Measure
    placement: Placement
    gone: dict[str, float | None]  # per measure: share of the change that disappears
    reorganisation: bool


def under_layout(newer: SnapshotMap, older: SnapshotMap) -> tuple[SnapshotMap, Placement]:
    """A copy of `newer` whose files carry the modules and roles of `older`."""
    direct: dict[str, Counter[tuple[str, str]]] = {}
    below: dict[str, Counter[tuple[str, str]]] = {}
    for file in newer.files.values():
        old = older.files.get(file.id)
        if old is None or old.module is None:
            continue
        vote = (old.module, old.role)
        folder = dirname(file.path)
        direct.setdefault(folder, Counter())[vote] += 1
        for level in _folders_up(folder):
            below.setdefault(level, Counter())[vote] += 1

    files: dict[str, FileInfo] = {}
    by_id = by_folder = kept = 0
    for file_id, file in newer.files.items():
        old = older.files.get(file_id)
        if old is not None:
            files[file_id] = replace(file, module=old.module, role=old.role)
            by_id += 1
            continue
        votes = _votes_for(dirname(file.path), direct, below)
        if votes is None:
            files[file_id] = file
            kept += 1
            continue
        module, role = _majority(votes)
        folder = older.modules.get(module)
        if folder and file.path.startswith(folder.rstrip("/") + "/"):
            role = _role_in(file.path, folder)  # the folder kind it sits in, as in §7.3
        files[file_id] = replace(file, module=module, role=role)
        by_folder += 1

    modules = dict(older.modules)
    for file in files.values():
        if file.module and file.module not in modules and file.module in newer.modules:
            modules[file.module] = newer.modules[file.module]
    relaid = replace(newer, files=files, modules=dict(sorted(modules.items())))
    return relaid, Placement(by_id=by_id, by_folder=by_folder, kept=kept)


def measure(smap: SnapshotMap, decisions: Sequence[Decision]) -> Measure:
    """Exceptions per 1,000 production lines over every checkable decision, and the
    weight of links between different modules."""
    exceptions = 0
    for decision in sorted(decisions, key=lambda d: d.id):
        result = check_decision(decision, smap)
        if result is not None:
            exceptions += result.exceptions
    return Measure(
        exceptions_per_kloc=per_kloc(exceptions, smap.production_loc()),
        cross_module_links=sum(smap.module_weights().values()),
    )


def changed(older: float, newer: float, min_change_share: float) -> bool:
    """Whether a measure moved by more than the minimum share of its older value."""
    if older == 0:
        return newer != 0
    return abs(newer - older) > min_change_share * abs(older)


def share_gone(older: float, new_layout: float, old_layout: float) -> float:
    """The share of the change under the new layout that disappears under the old one.

    1 when the old layout gives the older value back, 0 when it gives the same change,
    below 0 when the old layout moves even further.
    """
    return 1 - abs(old_layout - older) / abs(new_layout - older)


def remeasure(
    older: SnapshotMap,
    newer: SnapshotMap,
    decisions: Sequence[Decision],
    cfg: Mapping[str, Any],
    *,
    older_measure: Measure | None = None,
) -> tuple[Remeasure, SnapshotMap]:
    """The three measurements of one pair, whether it is a reorganisation, and `newer`
    under the older layout. `cfg` is `settings["report"]["before_after"]`."""
    relaid, placement = under_layout(newer, older)
    before = older_measure or measure(older, decisions)
    new_layout = measure(newer, decisions)
    old_layout = measure(relaid, decisions)
    gone: dict[str, float | None] = {}
    for name in MEASURES:
        a, b, c = getattr(before, name), getattr(new_layout, name), getattr(old_layout, name)
        gone[name] = (
            round(share_gone(a, b, c), 6) if changed(a, b, float(cfg["min_change_share"])) else None
        )
    moved = [value for value in gone.values() if value is not None]
    reorganisation = any(value >= float(cfg["most_share"]) for value in moved)
    return (
        Remeasure(
            older=before,
            new_layout=new_layout,
            old_layout=old_layout,
            placement=placement,
            gone=gone,
            reorganisation=reorganisation,
        ),
        relaid,
    )


def _folders_up(folder: str) -> list[str]:
    """`folder` and every folder above it, nearest first, without the repository root."""
    out = []
    while folder:
        out.append(folder)
        folder = dirname(folder)
    return out


def _votes_for(
    folder: str,
    direct: Mapping[str, Counter[tuple[str, str]]],
    below: Mapping[str, Counter[tuple[str, str]]],
) -> Counter[tuple[str, str]] | None:
    if direct.get(folder):
        return direct[folder]
    for level in _folders_up(folder):
        if below.get(level):
            return below[level]
    return None


def _role_in(path: str, module_folder: str) -> str:
    """The folder directly under the module folder that holds `path`, or "" (§7.3)."""
    rest = path[len(module_folder.rstrip("/")) + 1 :].split("/")
    return rest[0] if len(rest) > 1 else ""


def _majority(votes: Counter[tuple[str, str]]) -> tuple[str, str]:
    """The most common module, then the most common role in it; ties to the first name."""
    modules: Counter[str] = Counter()
    for (module, _role), n in votes.items():
        modules[module] += n
    module = min(modules, key=lambda m: (-modules[m], m))
    roles = {role: n for (m, role), n in votes.items() if m == module}
    role = min(roles, key=lambda r: (-roles[r], r))
    return module, role
