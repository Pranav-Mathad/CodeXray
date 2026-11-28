"""Project-level yardsticks and the module order (spec.md §9.5), per snapshot.

The same for every project and every date, shown without a grade:

- `against_grain_share`: share of cross-module link weight pointing against the main
  direction, with `against_grain_links` and `cross_module_links` beside it;
- `two_way_module_pairs`: pairs of modules that use each other;
- `decisions_<status>`: decisions by status, for all five statuses;
- `exceptions_per_kloc`: exceptions to checkable decisions per 1,000 production lines.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Sequence
from typing import Any

from codexray.analyze.checks import per_kloc
from codexray.analyze.grain import against_grain, module_order, two_way_pairs
from codexray.analyze.snapshot import SnapshotMap

STATUSES = ("broken", "slipping", "spreading", "holding", "mostly_holding")


def ordered_modules(smap: SnapshotMap) -> list[str]:
    """Every module of the snapshot, users first and foundations last."""
    weights: dict[tuple[str, str], int] = dict(smap.module_weights())
    for module in smap.modules:
        weights.setdefault((module, module), 0)  # modules without links still get a place
    return module_order(weights)


def yardstick_rows(
    smap: SnapshotMap, order: list[str], checks: Sequence[dict[str, Any]]
) -> list[dict[str, Any]]:
    weights = smap.module_weights()
    against, total = against_grain(weights, order)
    statuses = Counter(row["status"] for row in checks)
    exceptions = sum(row["exceptions"] for row in checks)
    values: dict[str, float] = {
        "against_grain_share": round(against / total, 6) if total else 0.0,
        "against_grain_links": against,
        "cross_module_links": total,
        "two_way_module_pairs": len(two_way_pairs(weights)),
        "exceptions_per_kloc": per_kloc(exceptions, smap.production_loc()),
    }
    for status in STATUSES:
        values[f"decisions_{status}"] = statuses.get(status, 0)
    return [
        {"repo": smap.repo, "snapshot_sha": smap.sha, "name": name, "value": float(value)}
        for name, value in sorted(values.items())
    ]


def order_rows(smap: SnapshotMap, order: list[str]) -> list[dict[str, Any]]:
    return [
        {"repo": smap.repo, "snapshot_sha": smap.sha, "position": i, "module_id": module}
        for i, module in enumerate(order)
    ]
