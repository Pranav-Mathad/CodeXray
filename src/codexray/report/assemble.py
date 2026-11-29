"""Candidate findings become ranked `Finding` records with template text (spec.md §11.1, §11.2).

Ranking is arithmetic alone (`ranking.rank`). The text is the template sentence built
from facts (`templates`), so the result is complete with no AI call. An AI judgement is
shown beside a finding when Stage 6 has stored one; it never changes the order.
"""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import duckdb

from codexray.core import contracts
from codexray.core.contracts import Decision, Finding
from codexray.core.errors import CodeXrayError
from codexray.model.rollup import Tree
from codexray.report import templates
from codexray.report.line_shares import LineOrigin
from codexray.report.ranking import Ranked, RankInput, rank


@dataclass(frozen=True)
class Snapshot:
    date: str
    sha: str
    role: str


def snapshots(con: duckdb.DuckDBPyConnection, repo: str) -> list[Snapshot]:
    rows = con.execute(
        "SELECT snapshot_date, snapshot_sha, role FROM snapshots WHERE repo = ? "
        "ORDER BY snapshot_date, snapshot_sha",
        [repo],
    ).fetchall()
    return [Snapshot(str(date), sha, role) for date, sha, role in rows]


def module_of(tree: Tree, node_id: str) -> str | None:
    """The module that holds a node of any level, or None when it is not on the map."""
    file_id = node_id.split("#", 1)[0]
    if file_id not in tree.level or tree.level[file_id] in ("repo", "area"):
        return None
    return tree.lift(file_id, "module")


def short_names(node_ids: Sequence[str]) -> dict[str, str]:
    """A readable name per node: the last part of its path, longer where two would match."""

    def parts(node_id: str) -> list[str]:
        if "#" in node_id:
            return [node_id.rsplit("#", 1)[1]]
        return node_id.split(":", 1)[-1].split("/") or [node_id]

    # A module shows its folder and the one above it, which says where it sits.
    depth = {n: min(2, len(parts(n))) if n.startswith("M:") else 1 for n in node_ids}
    while True:
        names = {n: "/".join(parts(n)[-depth[n] :]) for n in depth}
        clash = {n for n in names if sum(1 for m in names if names[m] == names[n]) > 1}
        grow = [n for n in clash if depth[n] < len(parts(n))]
        if not grow:
            return names
        for node_id in grow:
            depth[node_id] += 1


class _Fill(dict):
    def __missing__(self, key: str) -> str:
        raise KeyError(key)


def _title(record: Mapping[str, Any], titles: Mapping[str, str]) -> str:
    """The headline from `titles`: by role, by position (`first`, `second`) and by fact.

    A finding whose targets are all one node uses `<type>_inside` when it is given, so a
    finding inside one module does not read as the module using itself.
    """
    targets = record["targets"]
    names = short_names([t["node_id"] for t in targets])
    values = _Fill({f["key"]: f["value"] for f in record["facts"]})
    for target in targets:
        values.setdefault(target["role"], names[target["node_id"]])
    values["type"] = record["type"].replace("_", " ").capitalize()
    for key, target in zip(("first", "second"), targets, strict=False):
        values[key] = names[target["node_id"]]
    values.setdefault("first", "")
    key = record["type"]
    if len({t["node_id"] for t in targets}) == 1 and f"{key}_inside" in titles:
        key = f"{key}_inside"
    try:
        return titles[key].format_map(values)
    except (KeyError, IndexError):
        return titles["fallback"].format_map(values)


def load_candidates(con: duckdb.DuckDBPyConnection, repo: str, sha: str) -> list[dict[str, Any]]:
    rows = con.execute(
        "SELECT finding_id, type, decision_id, targets, facts, evidence FROM candidate_findings "
        "WHERE repo = ? AND snapshot_sha = ? ORDER BY finding_id",
        [repo, sha],
    ).fetchall()
    return [
        {
            "id": row[0],
            "type": row[1],
            "decision_id": row[2],
            "targets": json.loads(row[3]),
            "facts": json.loads(row[4]),
            "evidence": json.loads(row[5]),
        }
        for row in rows
    ]


def _fact(record: Mapping[str, Any], key: str | None) -> float:
    for fact in record["facts"]:
        if fact["key"] == key and isinstance(fact["value"], int | float):
            return float(fact["value"])
    return 0.0


def load_ai_judgements(folder: Path) -> dict[str, contracts.Judgement]:
    """Judgements Stage 6 stored for single findings, by finding id.

    Only files holding a judgement with `status: "ai"` are taken; Stage 6's other files
    (template judgements, the answer cache, the call lists) are not judgements and are
    passed over. A file that is not JSON, or that says it is an AI judgement and does not
    validate, is an error naming the file.
    """
    found: dict[str, contracts.Judgement] = {}
    if not folder.is_dir():
        return found
    for path in sorted(folder.rglob("*.json")):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except ValueError as exc:
            raise CodeXrayError(f"{path} is not valid JSON: {exc}") from exc
        if not isinstance(data, dict) or data.get("status") != "ai":
            continue
        try:
            judgement = contracts.Judgement.model_validate(data)
        except ValueError as exc:
            raise CodeXrayError(f"{path} is not a valid AI judgement: {exc}") from exc
        found.setdefault(judgement.finding_id, judgement)
    return found


def load_simulations(path: Path) -> dict[str, contracts.Simulation]:
    """The fix simulation Stage 6 stored per finding id (`judgements/simulations.json`,
    spec.md §8.5); {} when Stage 6 has not run. A file that does not validate is an error."""
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            raise ValueError("expected an object of finding id to simulation")
        return {
            str(finding_id): contracts.Simulation.model_validate(simulation)
            for finding_id, simulation in sorted(data.items())
        }
    except ValueError as exc:
        raise CodeXrayError(f"{path} is not a valid simulations file: {exc}") from exc


def load_descriptions(path: Path) -> dict[str, contracts.NodeDescription]:
    """Job C's module descriptions by node id (`judgements/descriptions.json`, spec.md §8.1);
    {} when Stage 6 has not run. Every entry must be AI text, one per node; a file that does
    not validate is an error."""
    if not path.is_file():
        return {}
    found: dict[str, contracts.NodeDescription] = {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, list):
            raise ValueError("expected a list of descriptions")
        for item in data:
            description = contracts.NodeDescription.model_validate(item)
            if description.source != "ai":
                raise ValueError(f"the description of {description.node_id} is not AI text")
            if description.node_id in found:
                raise ValueError(f"two descriptions of {description.node_id}")
            found[description.node_id] = description
    except ValueError as exc:
        raise CodeXrayError(f"{path} is not a valid descriptions file: {exc}") from exc
    return dict(sorted(found.items()))


def _trend(series: Sequence[tuple[Snapshot, float | None]], sponsor_date: str) -> contracts.Trend:
    """`series` holds the breach size at every snapshot, None where the finding is absent."""
    present = [(snap, value) for snap, value in series if value is not None]
    first, last = present[0], present[-1]
    if first[0].date > sponsor_date:
        status = "new_since_2025_03"
    else:
        base = next((v for s, v in present if s.role == "sponsor_date"), first[1])
        status = "worse" if last[1] > base else "better" if last[1] < base else "unchanged"
    return contracts.Trend(
        first_seen=first[0].date,
        status=status,
        series=[
            contracts.TrendPoint(snapshot_date=snap.date, value=float(value or 0.0))
            for snap, value in series
        ],
    )


def assemble(
    con: duckdb.DuckDBPyConnection,
    manifest: contracts.Manifest,
    settings: Mapping[str, Any],
    decisions: Mapping[str, Decision],
    tree: Tree,
    end: Snapshot,
    judgements: Mapping[str, contracts.Judgement],
    origin: LineOrigin,
) -> tuple[list[Finding], list[Ranked]]:
    """Every finding of the END snapshot, in final order, with the ranking behind it.

    `origin` gives each finding the shares of its evidence lines (`line_shares`).
    """
    repo = manifest.repo
    report, analyze = settings["report"], settings["analyze"]
    ranking = report["ranking"]
    candidates = load_candidates(con, repo, end.sha)
    by_id = {record["id"]: record for record in candidates}

    items = []
    for record in candidates:
        decision = decisions.get(record["decision_id"] or "")
        if record["decision_id"] and decision is None:
            raise CodeXrayError(
                f"finding {record['id']} names decision {record['decision_id']}, which is not "
                "in decisions.yaml; run `codexray analyze` again"
            )
        authority = (
            analyze["authority"][decision.source.kind]
            if decision
            else ranking["pressure_point_authority"]
        )
        nodes = [t["node_id"] for t in record["targets"]]
        places = _fact(record, ranking["places_fact"].get(record["type"])) or len(nodes) or 1
        items.append(
            RankInput(
                finding_id=record["id"],
                type=record["type"],
                breach=_fact(record, ranking["breach_fact"].get(record["type"])),
                reach=_fact(record, ranking["reach_fact"]),
                pressure=_fact(record, ranking["pressure_fact"]),
                authority=float(authority),
                places=int(places),
                nodes=frozenset(nodes),
                modules=frozenset(m for m in (module_of(tree, n) for n in nodes) if m),
            )
        )
    ranked = rank(items, report)

    # The breach size of every finding id at every snapshot, for the trend.
    history: dict[str, dict[str, float]] = {}
    for finding_id, kind, sha, facts in con.execute(
        "SELECT finding_id, type, snapshot_sha, facts FROM candidate_findings WHERE repo = ? "
        "ORDER BY finding_id, snapshot_sha",
        [repo],
    ).fetchall():
        if finding_id in by_id:
            value = _fact({"facts": json.loads(facts)}, ranking["breach_fact"].get(kind))
            history.setdefault(finding_id, {})[sha] = value
    all_snapshots = snapshots(con, repo)
    sponsor_date = settings["repository"]["ai_evidence"]["sponsor_date"]
    prefix = report["bundle"]["offending_role_prefix"]

    findings = []
    for place in ranked:
        record = by_id[place.finding_id]
        decision = decisions.get(record["decision_id"] or "")
        evidence = [contracts.Evidence.model_validate(e) for e in record["evidence"]]
        caveats = []
        offending = sum(1 for e in evidence if e.role.startswith(prefix))
        breach = _fact(record, ranking["breach_fact"].get(record["type"]))
        if record["type"] in report["bundle"]["exception_types"] and 0 < offending < breach:
            caveats.append(f"Shows {offending} of {int(breach)} offending lines.")
        if place.related_to:
            caveats.append(
                "Shares at least half of its code with a higher-ranked finding: "
                f"{place.related_to}."
            )
        by_rule = any(e.role == "name used" for e in evidence)
        linked = record["type"] in report["bundle"]["exception_types"]
        finding = Finding(
            id=record["id"],
            run=contracts.FindingRun(
                end_sha=manifest.end_sha,
                snapshot_sha=end.sha,
                snapshot_date=end.date,
                params_hash=manifest.params_hash,
            ),
            type=record["type"],
            decision_id=record["decision_id"],
            title=_title(record, report["titles"]),
            summary="-",
            targets=[contracts.Target.model_validate(t) for t in record["targets"]],
            facts=[contracts.Fact.model_validate(f) for f in record["facts"]],
            evidence=evidence,
            priority=contracts.Priority(
                S=place.S,
                R=place.R,
                P=place.P,
                A=place.A,
                ease=place.ease,
                score=place.score,
                rank=place.rank,
            ),
            trend=_trend(
                [(s, history.get(record["id"], {}).get(s.sha)) for s in all_snapshots]
                if record["id"] in history
                else [(end, breach)],
                sponsor_date,
            ),
            origin=origin.finding_origin(evidence, end.sha),
            link_quality=(
                contracts.LinkQuality(how="same-folder" if by_rule else "import-path")
                if linked
                else None
            ),
            caveats=caveats,
        )
        gates = analyze["gates"]
        finding = finding.model_copy(
            update={"summary": templates.finding_summary(finding, decision, gates)}
        )
        judgement = judgements.get(finding.id) or templates.template_judgement(
            finding, decision, gates
        )
        findings.append(finding.model_copy(update={"judgement": judgement}))
    return findings, ranked
