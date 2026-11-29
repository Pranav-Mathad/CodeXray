"""Two readings over time: a decision's status (spec.md §9.2) and emerging hotspots (§12.2).

Plain values in and out; no database. Every threshold comes from the settings argument.
Time is measured from the snapshot's end date that the caller passes, never from today,
so the same functions serve every snapshot.

Readings of the spec's wording that are choices, open to change:

- "Over the last two snapshots" compares the last point with the point two positions
  earlier, or with the first point when the series is shorter. A fall is measured in
  percentage points and rounded to 9 places, so 0.95 to 0.94 is exactly 1 point.
- "The pre-2025 range" is the highest exceptions per 1,000 lines among points dated
  before `slipping_range_before` (default 2025-01-01). "Rose beyond" it means by more
  than `slipping_rise_margin_per_kloc` exceptions per 1,000 lines (default 0), so a
  handful of new exceptions on a near-zero range is not a slip. With no such point, that
  half of the slipping rule is skipped.
- "Growing coverage" means more modules covered than at the previous point.
- Hotspot windows are whole calendar months counted back from the end date: recent is
  (end - recent_months, end], prior is (end - recent_months - prior_months, end -
  recent_months]. Changes after the end date are ignored. A file first seen inside the
  two windows together is new and left out; a file missing from `first_seen` counts as
  first seen at its earliest change given.
- The z threshold is compared before rounding (to 9 places, against float noise); the
  reported z is rounded to 2 places.
"""

from __future__ import annotations

import calendar
import math
from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date

SLIPPING_RANGE_BEFORE = "2025-01-01"


@dataclass(frozen=True)
class CheckPoint:
    snapshot_date: str  # "YYYY-MM-DD"
    conformance: float  # 0..1
    exceptions_per_kloc: float
    modules_covered: int


@dataclass(frozen=True)
class Hotspot:
    path: str
    recent: int  # changes in the last `recent_months`
    prior: float  # expected changes in a window of the same length, from the prior months
    z: float  # rounded to 2 places


def decision_status(series: Sequence[CheckPoint], thresholds: Mapping[str, float]) -> str:
    """broken | slipping | spreading | holding | mostly_holding; the first rule that matches.

    `series` is oldest first and its last point is "now". `thresholds` is
    `settings["analyze"]["status"]`.
    """
    if not series:
        raise ValueError("a decision status needs at least one check point")
    now = series[-1]

    if now.conformance < thresholds["broken_below_conformance"]:
        return "broken"

    earlier = series[-3] if len(series) >= 3 else series[0]
    fall = round((earlier.conformance - now.conformance) * 100, 9)
    if fall > thresholds["slipping_drop_points"]:
        return "slipping"
    before = str(thresholds.get("slipping_range_before", SLIPPING_RANGE_BEFORE))
    baseline = [p.exceptions_per_kloc for p in series if p.snapshot_date < before]
    margin = float(thresholds.get("slipping_rise_margin_per_kloc", 0.0))
    if baseline and round(now.exceptions_per_kloc - max(baseline), 9) > margin:
        return "slipping"

    if len(series) >= 2 and now.modules_covered > series[-2].modules_covered:
        return "spreading"

    if now.conformance >= thresholds["holding_at_least_conformance"]:
        return "holding"
    return "mostly_holding"


def emerging_hotspots(
    changes: Iterable[tuple[str, date]],
    end_date: date,
    first_seen: Mapping[str, date],
    settings: Mapping[str, float],
) -> list[Hotspot]:
    """Files whose change rate jumped, sorted by (-z, path).

    `changes` are (path, committer date) pairs with bot and restructuring commits already
    removed. `settings` is `settings["analyze"]["emerging_hotspots"]`.
    """
    recent_months = int(settings["recent_months"])
    prior_months = int(settings["prior_months"])
    recent_start = _months_before(end_date, recent_months)
    prior_start = _months_before(end_date, recent_months + prior_months)

    recent: Counter[str] = Counter()
    prior: Counter[str] = Counter()
    earliest: dict[str, date] = {}
    for path, day in changes:
        if path not in earliest or day < earliest[path]:
            earliest[path] = day
        if recent_start < day <= end_date:
            recent[path] += 1
        elif prior_start < day <= recent_start:
            prior[path] += 1

    found = []
    for path in sorted(recent):
        if first_seen.get(path, earliest[path]) > prior_start:
            continue
        count = recent[path]
        expected = prior[path] * recent_months / prior_months
        z = (count - expected) / math.sqrt(expected + 1)
        if round(z, 9) < settings["min_z"]:
            continue
        if count / recent_months < settings["min_recent_changes_per_month"]:
            continue
        found.append(Hotspot(path, count, expected, round(z, 2)))
    return sorted(found, key=lambda h: (-h.z, h.path))


def _months_before(day: date, months: int) -> date:
    """The same day `months` calendar months earlier, clamped to the end of that month."""
    index = day.year * 12 + day.month - 1 - months
    year, month = divmod(index, 12)
    month += 1
    return date(year, month, min(day.day, calendar.monthrange(year, month)[1]))
