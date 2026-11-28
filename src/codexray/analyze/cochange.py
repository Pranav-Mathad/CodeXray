"""Hidden partners: files in different modules that keep changing together although no
link connects them (spec.md §9.3).

Plain values in and out. The caller limits the changes to the time window and removes
bot commits first. Every threshold comes from the `gates` argument.

"At least 30% of their changes" is read as: the shared commits are at least that share
of the changes of each file, so share = shared / max(changes_a, changes_b).

A commit touching more than `ignore_commits_over_files` paths is skipped entirely: its
paths count neither as changes nor as shared commits. The cap counts every path the
commit touched, including paths that belong to no module.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass
from itertools import combinations


@dataclass(frozen=True)
class Partner:
    a: str  # path, a < b
    b: str
    shared_commits: list[str]  # sorted commit ids
    changes_a: int
    changes_b: int
    share: float  # len(shared_commits) / max(changes_a, changes_b), rounded to 4 places


def hidden_partners(
    changes: Iterable[tuple[str, Sequence[str]]],
    module_of: Mapping[str, str],
    linked: Collection[frozenset[str]],
    gates: Mapping[str, float],
) -> list[Partner]:
    """Pairs that pass every gate, sorted by (-len(shared_commits), a, b)."""
    max_files = gates["ignore_commits_over_files"]
    min_shared = gates["min_shared_commits"]
    min_share = gates["min_share_of_changes"]
    links = set(linked)

    counts: Counter[str] = Counter()
    shared: dict[tuple[str, str], set[str]] = defaultdict(set)
    for commit, paths in changes:
        touched = set(paths)
        if len(touched) > max_files:
            continue
        known = sorted(p for p in touched if p in module_of)
        counts.update(known)
        for a, b in combinations(known, 2):
            if module_of[a] != module_of[b]:
                shared[(a, b)].add(commit)

    found = []
    for (a, b), commits in shared.items():
        if len(commits) < min_shared or frozenset((a, b)) in links:
            continue
        share = len(commits) / max(counts[a], counts[b])
        if round(share, 9) < min_share:
            continue
        found.append(Partner(a, b, sorted(commits), counts[a], counts[b], round(share, 4)))
    return sorted(found, key=lambda p: (-len(p.shared_commits), p.a, p.b))
