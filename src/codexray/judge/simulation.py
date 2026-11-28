"""Fix simulation on a copy of the module link matrix (spec.md §8.5).

A proposed fix is applied to a copy of the matrix and the result is compared with the
original: is the offending link gone, how many loops remain, and did anything new break.
This is what lets the report say "fix checked by simulation". Input matrices are never
modified.

A matrix maps (source module, target module) to the number of links. Links inside one
module do not count, so a cell with both ends in one module, or with a count of zero, is
not part of the matrix; a link that becomes module-internal disappears from it.

Batch simulation sorts the moves by finding id. A move whose own simulation on the
original matrix fails, leaves its target in place or adds exceptions is skipped; the rest
are applied one after another on one copy, and a move that can no longer be applied there
(a cell would go below zero) is skipped too. Totals are reported against the original.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass

from codexray.core.contracts import BatchSimulation, CellChange, Simulation

Links = dict[tuple[str, str], int]
ExceptionsOf = Callable[[Links], set[str]]


@dataclass(frozen=True)
class Move:
    """Move one symbol from module `src` to module `dst`."""

    finding_id: str
    src: str
    dst: str
    target: tuple[str, str]  # the cell the fix is meant to empty
    links_in: Mapping[str, int]  # module -> links it has into the symbol
    links_out: Mapping[str, int]  # module -> links the symbol's own code has into it


def loops(links: Links) -> int:
    """Two-way module pairs: modules that use each other."""
    cells = _clean(links)
    return sum(1 for a, b in cells if a < b and (b, a) in cells)


def not_simulated() -> Simulation:
    return Simulation(simulated=False)


def simulate_remove_link(
    links: Links, cell: tuple[str, str], count: int, exceptions_of: ExceptionsOf
) -> Simulation:
    """Remove `count` links from one cell."""
    before = _clean(links)
    after = dict(before)
    _add(after, cell, -count)
    return _simulation(before, after, cell, exceptions_of)


def simulate_move(links: Links, move: Move, exceptions_of: ExceptionsOf) -> Simulation:
    """Move one symbol between modules and re-point the links into and out of it."""
    before = _clean(links)
    after = dict(before)
    _apply(after, move)
    return _simulation(before, after, move.target, exceptions_of)


def simulate_batch(
    links: Links, moves: Sequence[Move], exceptions_of: ExceptionsOf
) -> BatchSimulation:
    """Every move whose own simulation succeeds cleanly, applied together in id order."""
    original = _clean(links)
    current = dict(original)
    applied = skipped = 0
    for move in sorted(moves, key=lambda m: m.finding_id):
        try:
            alone = simulate_move(original, move, exceptions_of)
        except ValueError:
            skipped += 1
            continue
        if not alone.target_link_removed or alone.new_exceptions:
            skipped += 1
            continue
        trial = dict(current)
        try:
            _apply(trial, move)
        except ValueError:
            skipped += 1
            continue
        current = trial
        applied += 1

    removed, added, changes = _differences(original, current)
    return BatchSimulation(
        fixes_applied=applied,
        fixes_skipped=skipped,
        loops_before=loops(original),
        loops_after=loops(current),
        links_removed=removed,
        links_added=added,
        new_exceptions=_new_exceptions(original, current, exceptions_of),
        cell_changes=changes,
    )


def _apply(cells: Links, move: Move) -> None:
    """Apply a move in place (on a copy the caller owns)."""
    for module, count in sorted(move.links_in.items()):
        if module != move.src:
            _add(cells, (module, move.src), -count)
        if module != move.dst:
            _add(cells, (module, move.dst), count)
    for module, count in sorted(move.links_out.items()):
        if module != move.src:
            _add(cells, (move.src, module), -count)
        if module != move.dst:
            _add(cells, (move.dst, module), count)


def _add(cells: Links, cell: tuple[str, str], count: int) -> None:
    if cell[0] == cell[1] or count == 0:
        return
    value = cells.get(cell, 0) + count
    if value < 0:
        raise ValueError(f"cell {cell[0]} -> {cell[1]} would go below zero ({value})")
    if value == 0:
        cells.pop(cell, None)
    else:
        cells[cell] = value


def _simulation(
    before: Links, after: Links, target: tuple[str, str], exceptions_of: ExceptionsOf
) -> Simulation:
    removed, added, changes = _differences(before, after)
    return Simulation(
        simulated=True,
        target_link_removed=target not in after,
        loops_before=loops(before),
        loops_after=loops(after),
        links_removed=removed,
        links_added=added,
        new_exceptions=_new_exceptions(before, after, exceptions_of),
        cell_changes=changes,
    )


def _differences(before: Links, after: Links) -> tuple[int, int, list[CellChange]]:
    removed = added = 0
    changes = []
    for cell in sorted(before.keys() | after.keys()):
        old, new = before.get(cell, 0), after.get(cell, 0)
        if old == new:
            continue
        removed += max(0, old - new)
        added += max(0, new - old)
        changes.append(CellChange(src=cell[0], dst=cell[1], before=old, after=new))
    return removed, added, changes


def _new_exceptions(before: Links, after: Links, exceptions_of: ExceptionsOf) -> list[str]:
    return sorted(exceptions_of(dict(after)) - exceptions_of(dict(before)))


def _clean(links: Links) -> Links:
    """A copy without module-internal cells and without cells of zero or less."""
    return {cell: count for cell, count in links.items() if cell[0] != cell[1] and count > 0}
