"""Measures and input variations behind the stability table (spec.md §11.3).

How much two rankings agree (overlap of the first k, rank-biased overlap), and the
deterministic variations the pipeline is re-run with (a seeded share of commits removed,
each weight moved up and down). Plain values in and out; the re-runs happen elsewhere.

Rank-biased overlap is the extrapolated form, RBO_ext, of Webber, Moffat and Zobel
(2010), eq. 32, for two finite lists without duplicates that may differ in length:
identical lists give 1.0 and disjoint lists 0.0. Results are rounded to 12 places so
that float noise does not change the printed value.
"""

from __future__ import annotations

import math
import random
from collections.abc import Mapping, Sequence

PLACES = 12
WEIGHT_PLACES = 6


def top_k_overlap(a: Sequence[str], b: Sequence[str], k: int) -> int:
    """How many ids the first k of `a` and the first k of `b` share."""
    return len(set(a[:k]) & set(b[:k]))


def rbo(a: Sequence[str], b: Sequence[str], p: float = 0.9) -> float:
    """Extrapolated rank-biased overlap of two rankings, 0..1."""
    if not 0 < p < 1:
        raise ValueError("p must be between 0 and 1")
    for ranking in (a, b):
        if len(set(ranking)) != len(ranking):
            raise ValueError("rank-biased overlap needs rankings without duplicates")
    if not a and not b:
        return 1.0
    if not a or not b:
        return 0.0

    short, long = (a, b) if len(a) <= len(b) else (b, a)
    s, length = len(short), len(long)
    seen_short: set[str] = set()
    seen_long: set[str] = set()
    overlap = 0
    overlap_at_s = 0
    total = 0.0
    for d in range(1, length + 1):
        item_long = long[d - 1]
        if d <= s:
            item_short = short[d - 1]
            overlap += (item_short in seen_long) + (item_long in seen_short)
            overlap += item_short == item_long
            seen_short.add(item_short)
            seen_long.add(item_long)
            if d == s:
                overlap_at_s = overlap
        else:
            overlap += item_long in seen_short
            seen_long.add(item_long)
        total += overlap / d * p**d
        if d > s:
            total += overlap_at_s * (d - s) / (s * d) * p**d
    tail = ((overlap - overlap_at_s) / length + overlap_at_s / s) * p**length
    return round((1 - p) / p * total + tail, PLACES)


def prefix_weight(p: float, depth: int) -> float:
    """The share of rank-biased overlap's weight carried by the first `depth` ranks."""
    if not 0 < p < 1 or depth < 1:
        raise ValueError("p must be between 0 and 1 and depth at least 1")
    partial = sum(p**i / i for i in range(1, depth))
    value = 1 - p ** (depth - 1) + (1 - p) / p * depth * (math.log(1 / (1 - p)) - partial)
    return round(value, PLACES)


def drop_sample(ids: Sequence[str], share: float, seed: int) -> list[str]:
    """`ids` with round(len * share) of them removed at random, in their original order."""
    if not 0 <= share <= 1:
        raise ValueError("share must be between 0 and 1")
    drop = set(random.Random(seed).sample(range(len(ids)), round(len(ids) * share)))
    return [item for index, item in enumerate(ids) if index not in drop]


def weight_variants(weights: Mapping[str, float], share: float) -> list[dict[str, float]]:
    """Each weight moved by +share and by -share, renormalised to sum to 1.

    One pair per key, keys in sorted order, the raised variant first. Weights are rounded
    to 6 places; the rounding remainder goes to the weight that was moved, so each variant
    sums to exactly 1 at 6 places.
    """
    if not 0 <= share < 1:
        raise ValueError("share must be at least 0 and below 1")
    keys = sorted(weights)
    variants = []
    for key in keys:
        for factor in (1 + share, 1 - share):
            moved = {k: float(weights[k]) * (factor if k == key else 1) for k in keys}
            total = sum(moved.values())
            if total <= 0:
                raise ValueError("weights must sum to more than 0")
            others = {k: round(v / total, WEIGHT_PLACES) for k, v in moved.items() if k != key}
            others[key] = round(1 - sum(others.values()), WEIGHT_PLACES)
            variants.append({k: others[k] for k in keys})
    return variants
