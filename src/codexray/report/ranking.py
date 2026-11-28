"""Ranking arithmetic (spec.md §11.1). The AI has no influence on order.

    S = percentile of breach within the finding's own type
    R = percentile of reach, across all findings
    P = percentile of change pressure, across all findings
    A = authority of the rule
    score = round(A * (wS*S + wR*R + wP*P) * ease, 2)

A percentile is the share of the group whose value is less than or equal to this one, so
the largest value gets 1.0 and a group of one gets 1.0. For overloaded-class findings, A
and ease come from `ranking.overloaded_class` instead of the input.

Base order is score descending, then finding id ascending. Post-processing walks the base
order: a finding sharing enough nodes with an earlier unmerged finding is attached to it
as related and kept out of the top list; the top list then takes findings within the per
type, per module and overloaded-class limits, skipping the excluded types. Final order is
the top list, then everything else in base order.

Plain values in and out. Every weight and limit comes from `settings["report"]`.
"""

from __future__ import annotations

from bisect import bisect_right
from collections import Counter, defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass

OVERLOADED_CLASS = "overloaded_class"


@dataclass(frozen=True)
class RankInput:
    finding_id: str
    type: str  # one of the seven finding types
    breach: float  # violating links; class lines for overloaded_class
    reach: float  # files using the affected code directly or at one remove
    pressure: float  # non-bot changes in 12 months to the affected code
    authority: float  # 1.0 | 0.9 | 0.8 | 0.7
    places: int  # how many places the fix touches
    nodes: frozenset[str]  # node ids the finding covers
    modules: frozenset[str]  # module ids it belongs to


@dataclass(frozen=True)
class Ranked:
    finding_id: str
    S: float
    R: float
    P: float
    A: float
    ease: float
    score: float  # round(A * (wS*S + wR*R + wP*P) * ease, 2)
    rank: int  # 1..n in final order
    in_top: bool
    related_to: str | None  # id of the higher finding this one was merged under


def rank(items: Sequence[RankInput], settings: Mapping) -> list[Ranked]:
    """Every finding once, in final order."""
    ids = [item.finding_id for item in items]
    duplicates = sorted(i for i, n in Counter(ids).items() if n > 1)
    if duplicates:
        raise ValueError(f"finding ids must be unique: {', '.join(duplicates)}")

    ranking = settings["ranking"]
    post = settings["post_processing"]
    weights = ranking["weights"]

    breach_by_type: dict[str, list[float]] = defaultdict(list)
    for item in items:
        breach_by_type[item.type].append(item.breach)
    reaches = [item.reach for item in items]
    pressures = [item.pressure for item in items]

    parts: dict[str, tuple[float, float, float, float, float, float]] = {}
    for item in items:
        s = _percentile(item.breach, breach_by_type[item.type])
        r = _percentile(item.reach, reaches)
        p = _percentile(item.pressure, pressures)
        if item.type == OVERLOADED_CLASS:
            a = float(ranking[OVERLOADED_CLASS]["authority"])
            ease = float(ranking[OVERLOADED_CLASS]["ease"])
        else:
            a = float(item.authority)
            ease = _ease(item.places, ranking["ease"])
        score = round(a * (weights["S"] * s + weights["R"] * r + weights["P"] * p) * ease, 2)
        parts[item.finding_id] = (s, r, p, a, ease, score)

    base = sorted(items, key=lambda item: (-parts[item.finding_id][5], item.finding_id))
    related = _merge(base, float(post["merge_when_shared_nodes_at_least"]))
    top = _top(base, related, post)

    taken = set(top)
    rest = [item for item in base if item.finding_id not in taken]
    final = [item for item in base if item.finding_id in taken] + rest
    return [
        Ranked(
            item.finding_id,
            *parts[item.finding_id],
            rank=position,
            in_top=item.finding_id in taken,
            related_to=related.get(item.finding_id),
        )
        for position, item in enumerate(final, start=1)
    ]


def _percentile(value: float, group: Sequence[float]) -> float:
    """Share of the group whose value is less than or equal to `value`."""
    ordered = sorted(group)
    return bisect_right(ordered, value) / len(ordered)


def _ease(places: int, tiers: Sequence[Mapping]) -> float:
    """The first tier whose `max_places` is null or at least `places`."""
    for tier in tiers:
        if tier["max_places"] is None or places <= tier["max_places"]:
            return float(tier["value"])
    raise ValueError(f"no ease tier covers {places} places; the last tier needs max_places: null")


def _merge(base: Sequence[RankInput], at_least: float) -> dict[str, str]:
    """finding id -> id of the earlier unmerged finding it shares enough nodes with."""
    related: dict[str, str] = {}
    heads: list[RankInput] = []
    for item in base:
        for head in heads:
            smaller = min(len(item.nodes), len(head.nodes))
            if smaller and len(item.nodes & head.nodes) / smaller >= at_least:
                related[item.finding_id] = head.finding_id
                break
        else:
            heads.append(item)
    return related


def _top(base: Sequence[RankInput], related: Mapping[str, str], post: Mapping) -> list[str]:
    """Ids of the top list, in base order."""
    excluded = set(post["excluded_from_top"])
    max_overloaded = post["max_overloaded_class_in_top"]
    per_type: Counter[str] = Counter()
    per_module: Counter[str] = Counter()
    top: list[str] = []
    for item in base:
        if len(top) >= post["top_n"]:
            break
        if item.finding_id in related or item.type in excluded:
            continue
        if per_type[item.type] >= post["max_per_type_in_top"]:
            continue
        if any(per_module[m] >= post["max_per_module_in_top"] for m in item.modules):
            continue
        if item.type == OVERLOADED_CLASS and per_type[item.type] >= max_overloaded:
            continue
        top.append(item.finding_id)
        per_type[item.type] += 1
        per_module.update(item.modules)
    return top
