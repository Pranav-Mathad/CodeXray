"""Module order and the against-the-grain share (spec.md §9.5).

All modules are put into one order, users at the front and foundations at the back, by
repeating three steps until none are left:

  1. a module that uses no remaining module takes the next free place at the back;
  2. a module that no remaining module uses takes the next free place at the front;
  3. if neither exists, the module with the largest difference between link weight going
     out and coming in takes the next free place at the front, ties broken by name.

Steps 1 and 2 walk the remaining modules in name order and are repeated until neither
places a module, so with several candidates the first name goes furthest back (step 1)
or furthest forward (step 2). A link from a module to one nearer the front points
against the grain. The order is a deterministic approximation, not a proven minimum.

Plain values in and out: Weights maps (source module, target module) to the number of
file-to-file links between them. Self-links and weights of zero or less are not links.
"""

from __future__ import annotations

from collections.abc import Iterable

Weights = dict[tuple[str, str], int]


def module_order(weights: Weights) -> list[str]:
    """Every module named in `weights`, once each: front = users, back = foundations."""
    out: dict[str, dict[str, int]] = {}
    into: dict[str, dict[str, int]] = {}
    for source, target in weights:
        out.setdefault(source, {})
        into.setdefault(source, {})
        out.setdefault(target, {})
        into.setdefault(target, {})
    for (source, target), weight in _links(weights):
        out[source][target] = weight
        into[target][source] = weight

    remaining = set(out)
    front: list[str] = []
    back: list[str] = []  # filled from the back: the last module placed is nearest the front

    def remove(module: str) -> None:
        remaining.discard(module)
        for target in out.pop(module):
            del into[target][module]
        for source in into.pop(module):
            del out[source][module]

    while remaining:
        placed = True
        while placed:
            placed = False
            for module in sorted(remaining):
                if module in remaining and not out[module]:
                    back.append(module)
                    remove(module)
                    placed = True
            for module in sorted(remaining):
                if module in remaining and not into[module]:
                    front.append(module)
                    remove(module)
                    placed = True
        if remaining:
            best = max(
                sorted(remaining),
                key=lambda m: sum(out[m].values()) - sum(into[m].values()),
            )
            front.append(best)
            remove(best)

    return front + back[::-1]


def against_grain(weights: Weights, order: list[str]) -> tuple[int, int]:
    """(link weight pointing against the order, all cross-module link weight)."""
    position = {module: index for index, module in enumerate(order)}
    against = total = 0
    for (source, target), weight in _links(weights):
        if source not in position or target not in position:
            missing = sorted({source, target} - position.keys())
            raise ValueError(f"module not in the order: {', '.join(missing)}")
        total += weight
        if position[target] < position[source]:
            against += weight
    return against, total


def two_way_pairs(weights: Weights) -> list[tuple[str, str]]:
    """Pairs (a, b) with a < b where each uses the other, sorted."""
    linked = {pair for pair, _ in _links(weights)}
    return sorted((a, b) for a, b in linked if a < b and (b, a) in linked)


def _links(weights: Weights) -> Iterable[tuple[tuple[str, str], int]]:
    """Cross-module links with a positive weight, in sorted order."""
    return sorted(
        ((source, target), weight)
        for (source, target), weight in weights.items()
        if source != target and weight > 0
    )
