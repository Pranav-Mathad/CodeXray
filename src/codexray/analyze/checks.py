"""Checking a decision against the map at one snapshot (spec.md §9.1, §9.2).

The four shapes are queries on file-to-file links; none contains a language name.

- `forbid` (args `from`, `to`): opportunities are links from a `from` file; exceptions
  are those into a `to` file.
- `only_via` (args `target`, `door`): opportunities are links into a `target` module from
  another module; exceptions are those not into a `door` role.
- `direction` (args `from`, `to`): opportunities are links between `from` and `to` files
  either way; exceptions are those from `to` into `from`.
- `acyclic` (arg `scope`, default `M:*`): opportunities are links between `scope`
  modules; exceptions are those against the module order of spec.md §9.5, which together
  break every loop.

Selectors name files: `M:*` (every module), `M:<name>` (one module, by node id),
`role:<folder>` (spec.md §7.3), `path:<glob>` (fnmatch, `*` crosses folders), `kind:<kind>`
(production, test, generated). A selector may start with `!` to negate it, and a list
of selectors is their union. Every selector except `kind:` matches production files only.

`exceptions_allowed` entries are mappings with optional `from` and `to` path globs; an
exception link matching one is not counted as an exception (it stays an opportunity).
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from fnmatch import fnmatchcase
from typing import Any

from codexray.analyze.grain import module_order
from codexray.analyze.snapshot import FileInfo, Link, SnapshotMap
from codexray.analyze.trends import CheckPoint, decision_status
from codexray.core.contracts import Decision
from codexray.core.errors import CodeXrayError

Matcher = Callable[[FileInfo], bool]


@dataclass
class CheckResult:
    decision_id: str
    opportunities: int
    exceptions: int
    modules_covered: int
    exception_links: list[Link] = field(default_factory=list)  # after the allowed list

    def conformance(self) -> float:
        return 1.0 if not self.opportunities else 1 - self.exceptions / self.opportunities


def check_decision(decision: Decision, smap: SnapshotMap) -> CheckResult | None:
    """Opportunities and exceptions of one decision; None for one that is not checkable."""
    if decision.shape is None:
        return None
    args = decision.args
    files = smap.files
    if decision.shape == "forbid":
        a, b = _selector(args, "from", decision), _selector(args, "to", decision)
        opportunities = [lk for lk in smap.links if lk.src != lk.dst and a(files[lk.src])]
        breaking = [lk for lk in opportunities if b(files[lk.dst])]
    elif decision.shape == "only_via":
        target = _selector(args, "target", decision)
        doors = set(_names(args.get("door"), decision, "door"))
        opportunities = [
            lk
            for lk in smap.production_links()
            if target(files[lk.dst]) and files[lk.src].module != files[lk.dst].module
        ]
        breaking = [lk for lk in opportunities if files[lk.dst].role not in doors]
    elif decision.shape == "direction":
        x, y = _selector(args, "from", decision), _selector(args, "to", decision)
        opportunities = []
        breaking = []
        for lk in smap.links:
            s, d = files[lk.src], files[lk.dst]
            forward, backward = x(s) and y(d), y(s) and x(d)
            if forward or backward:
                opportunities.append(lk)
            if backward and not forward:
                breaking.append(lk)
    elif decision.shape == "acyclic":
        scope = _selector({"scope": args.get("scope", "M:*")}, "scope", decision)
        opportunities = [
            lk
            for lk in smap.production_links()
            if scope(files[lk.src])
            and scope(files[lk.dst])
            and files[lk.src].module != files[lk.dst].module
        ]
        weights: dict[tuple[str, str], int] = {}
        for lk in opportunities:
            pair = (files[lk.src].module, files[lk.dst].module)
            weights[pair] = weights.get(pair, 0) + smap.weight(lk)  # type: ignore[index]
        position = {m: i for i, m in enumerate(module_order(weights))}
        breaking = [
            lk
            for lk in opportunities
            if position[files[lk.dst].module] < position[files[lk.src].module]  # type: ignore[index]
        ]
    else:
        raise CodeXrayError(f"decision {decision.id} has unknown shape {decision.shape!r}")

    allowed = [_allowed(entry, decision) for entry in decision.exceptions_allowed]
    kept = [
        lk
        for lk in breaking
        if not any(rule(files[lk.src].path, files[lk.dst].path) for rule in allowed)
    ]
    covered = {m for lk in opportunities for m in (files[lk.src].module, files[lk.dst].module) if m}
    return CheckResult(
        decision_id=decision.id,
        opportunities=sum(smap.weight(lk) for lk in opportunities),
        exceptions=sum(smap.weight(lk) for lk in kept),
        modules_covered=len(covered),
        exception_links=kept,
    )


def per_kloc(exceptions: int, production_loc: int) -> float:
    return round(exceptions / (production_loc / 1000), 6) if production_loc else 0.0


def check_rows(
    decisions: Sequence[Decision],
    maps: Sequence[SnapshotMap],
    thresholds: dict[str, Any],
) -> tuple[list[dict[str, Any]], dict[tuple[str, str], CheckResult]]:
    """`decision_checks` rows for every checkable decision on every snapshot.

    `maps` is oldest first; the status at a snapshot uses the series up to it. A snapshot
    without a map, or where the decision has no opportunities, gets no row and stays out
    of the series: no data is not the same as full conformance.
    """
    rows = []
    results: dict[tuple[str, str], CheckResult] = {}
    for decision in sorted(decisions, key=lambda d: d.id):
        series: list[CheckPoint] = []
        for smap in maps:
            if not smap.files:
                continue  # no map at this snapshot: nothing was measured
            result = check_decision(decision, smap)
            if result is None:
                break
            if not result.opportunities:
                continue  # the rule does not apply here, which is not the same as holding
            results[(decision.id, smap.sha)] = result
            point = CheckPoint(
                snapshot_date=smap.snapshot_date.isoformat(),
                conformance=round(result.conformance(), 6),
                exceptions_per_kloc=per_kloc(result.exceptions, smap.production_loc()),
                modules_covered=result.modules_covered,
            )
            series.append(point)
            rows.append(
                {
                    "repo": smap.repo,
                    "snapshot_sha": smap.sha,
                    "decision_id": decision.id,
                    "opportunities": result.opportunities,
                    "exceptions": result.exceptions,
                    "conformance": point.conformance,
                    "exceptions_per_kloc": point.exceptions_per_kloc,
                    "modules_covered": point.modules_covered,
                    "status": decision_status(series, thresholds),
                }
            )
    return rows, results


def _selector(args: dict[str, Any], key: str, decision: Decision) -> Matcher:
    if key not in args:
        raise CodeXrayError(f"decision {decision.id} ({decision.shape}) needs args.{key}")
    parts = [_one(p, decision) for p in _names(args[key], decision, key)]
    return lambda f: any(match(f) for match in parts)


def _one(text: str, decision: Decision) -> Matcher:
    negate = text.startswith("!")
    body = text[1:] if negate else text
    kind, _, value = body.partition(":")
    if kind == "M":
        base: Matcher = (
            (lambda f: f.module is not None) if value == "*" else (lambda f: f.module == body)
        )
    elif kind == "role":
        base = lambda f: f.role == value  # noqa: E731
    elif kind == "path":
        base = lambda f: fnmatchcase(f.path, value)  # noqa: E731
    elif kind == "kind":
        return (lambda f: f.kind != value) if negate else (lambda f: f.kind == value)
    else:
        raise CodeXrayError(f"decision {decision.id}: unknown selector {text!r}")
    if negate:
        return lambda f: f.kind == "production" and not base(f)
    return lambda f: f.kind == "production" and base(f)


def _names(value: Any, decision: Decision, key: str) -> list[str]:
    if isinstance(value, str):
        return [value]
    if isinstance(value, list) and all(isinstance(v, str) for v in value):
        return list(value)
    raise CodeXrayError(f"decision {decision.id}: args.{key} must be a string or a list of them")


def _allowed(entry: Any, decision: Decision) -> Callable[[str, str], bool]:
    if not isinstance(entry, dict) or not set(entry) <= {"from", "to", "source", "note"}:
        raise CodeXrayError(
            f"decision {decision.id}: each allowed exception is a mapping with from/to globs"
        )
    src, dst = entry.get("from", "*"), entry.get("to", "*")
    return lambda a, b: fnmatchcase(a, src) and fnmatchcase(b, dst)
