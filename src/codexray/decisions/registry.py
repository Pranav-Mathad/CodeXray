"""The decision registry: the only reader and writer of the rules YAML (spec.md §9.1).

`load_decisions` reads `rules/<repo_id>.yaml` (or a run's `decisions.yaml`), and
`dump_decisions` writes the same format back, sorted by id, so the same decisions always
give the same bytes.

`computed_decisions` adds the decisions that need no person to propose them:

- **Measured habits**: two folder roles (the folder directly under a module, spec.md
  §7.3) shared by enough modules, with at least `habit.min_links` links between them and
  at least `habit.min_direction_share` of them in one direction, become
  `direction(role:<x>, role:<y>)`.
- **The universal rule**: production code does not depend on test code,
  `forbid(kind:production, kind:test)`.

Both are marked reviewed: they are measured or built in, not proposals.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date
from pathlib import Path
from typing import Any

import duckdb
import yaml
from pydantic import ValidationError

from codexray.core.contracts import Decision, DecisionSource, to_plain
from codexray.core.errors import CodeXrayError

UNIVERSAL_SLUG = "production-not-tests"


def load_decisions(path: Path) -> list[Decision]:
    """Every decision in a rules file, sorted by id; [] when the file does not exist."""
    if not path.is_file():
        return []
    data = yaml.safe_load(path.read_text(encoding="utf-8")) or []
    if not isinstance(data, list):
        raise CodeXrayError(f"{path} must hold a list of decisions")
    decisions = []
    for index, item in enumerate(data):
        try:
            decisions.append(Decision.model_validate(item))
        except ValidationError as error:
            first = error.errors()[0]
            where = ".".join(str(part) for part in first["loc"])
            raise CodeXrayError(f"{path}: decision {index + 1}, {where}: {first['msg']}") from None
    ids = [d.id for d in decisions]
    duplicates = sorted({i for i in ids if ids.count(i) > 1})
    if duplicates:
        raise CodeXrayError(f"{path}: decision ids appear twice: {', '.join(duplicates)}")
    return sorted(decisions, key=lambda d: d.id)


def dump_decisions(decisions: list[Decision]) -> str:
    """The rules YAML for `decisions`, sorted by id, fields in record order."""
    data = [to_plain(d) for d in sorted(decisions, key=lambda d: d.id)]
    return yaml.safe_dump(data, sort_keys=False, allow_unicode=True, width=100)


def computed_decisions(
    con: duckdb.DuckDBPyConnection,
    repo: str,
    snapshot_sha: str,
    settings: dict[str, Any],
    *,
    repo_id: str,
) -> list[Decision]:
    """Measured habits at `snapshot_sha`, then the universal rule, sorted by id.

    `settings` is `settings["analyze"]`.
    """
    from codexray.analyze.snapshot import load_snapshot

    habit = settings["habit"]
    smap = load_snapshot(con, repo, snapshot_sha, date.min, "", settings)
    modules_with_role: dict[str, set[str]] = defaultdict(set)
    production = [f for f in smap.files.values() if f.kind == "production" and f.module]
    for f in production:
        if f.role:
            modules_with_role[f.role].add(f.module)  # type: ignore[arg-type]
    module_count = len({f.module for f in production})
    shared = {
        role
        for role, modules in modules_with_role.items()
        if module_count and len(modules) / module_count >= habit["role_min_module_share"]
    }

    counts: dict[tuple[str, str], int] = defaultdict(int)
    for link in smap.production_links():
        a, b = smap.files[link.src].role, smap.files[link.dst].role
        if a in shared and b in shared and a != b:
            counts[(a, b)] += smap.weight(link)

    decisions = []
    for a, b in sorted({tuple(sorted(pair)) for pair in counts}):
        forward, back = counts.get((a, b), 0), counts.get((b, a), 0)
        total = forward + back
        if total < habit["min_links"]:
            continue
        x, y = (a, b) if forward >= back else (b, a)
        if max(forward, back) / total < habit["min_direction_share"]:
            continue
        covered = len(modules_with_role[x] | modules_with_role[y])
        decisions.append(
            Decision(
                id=f"{repo_id}/habit-{x}-uses-{y}",
                statement=f"Code in {x} folders uses code in {y} folders, never the reverse.",
                shape="direction",
                args={"from": f"role:{x}", "to": f"role:{y}"},
                source=DecisionSource(kind="habit"),
                scope={"modules_covered": covered},
                proposed_by="computed",
                reviewed=True,
            )
        )
    decisions.append(universal_decision(repo_id))
    return sorted(decisions, key=lambda d: d.id)


def universal_decision(repo_id: str) -> Decision:
    return Decision(
        id=f"{repo_id}/{UNIVERSAL_SLUG}",
        statement="Production code does not depend on test code.",
        shape="forbid",
        args={"from": "kind:production", "to": "kind:test"},
        source=DecisionSource(kind="universal"),
        proposed_by="computed",
        reviewed=True,
    )
