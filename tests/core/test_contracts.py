from __future__ import annotations

import importlib.util
import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from codexray.core import contracts as c
from codexray.core.runs import canonical_json

ROOT = Path(__file__).resolve().parents[2]
BUNDLES = ROOT / "web" / "public" / "bundles"


def _line_evidence(**changes: object) -> dict[str, object]:
    base: dict[str, object] = {
        "id": "E1",
        "repo": "example/fixture",
        "snapshot_sha": "0" * 40,
        "kind": "lines",
        "role": "offending import",
        "path": "a/b.src",
        "start_line": 3,
        "end_line": 3,
        "blob_sha": "b" * 40,
    }
    return base | changes


def test_line_evidence_must_name_its_lines() -> None:
    c.Evidence.model_validate(_line_evidence())
    with pytest.raises(ValidationError, match="missing blob_sha"):
        c.Evidence.model_validate(_line_evidence(blob_sha=None))
    with pytest.raises(ValidationError, match="start_line <= end_line"):
        c.Evidence.model_validate(_line_evidence(start_line=9, end_line=3))


def test_commit_evidence_must_name_a_commit() -> None:
    commits = {"id": "E2", "repo": "r", "snapshot_sha": "0" * 40, "kind": "commits", "role": "x"}
    with pytest.raises(ValidationError, match="at least one commit"):
        c.Evidence.model_validate(commits)
    c.Evidence.model_validate(commits | {"commits": ["a" * 40]})


def test_unknown_fields_are_rejected() -> None:
    with pytest.raises(ValidationError, match="extra"):
        c.Evidence.model_validate(_line_evidence(surprise=1))


def test_records_use_the_spec_field_names() -> None:
    fix = c.Fix.model_validate({"text": "t", "action": "move_symbol", "from": "M:a", "to": "M:b"})
    assert c.to_plain(fix)["from"] == "M:a"
    assert c.to_plain(c.FindingsFile(findings=[]))["schema"] == "codexray.findings/1"


def test_committed_schema_matches_the_models() -> None:
    committed = (ROOT / "schemas" / "codexray.schema.json").read_text(encoding="utf-8")
    assert committed == canonical_json(c.json_schema()), "run `make contracts`"


def test_committed_fixture_bundle_matches_its_generator() -> None:
    spec = importlib.util.spec_from_file_location(
        "make_fixture_bundle", ROOT / "scripts" / "make_fixture_bundle.py"
    )
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    for name, text in module.render().items():
        assert (BUNDLES / name).read_text(encoding="utf-8") == text, (
            "run `uv run python scripts/make_fixture_bundle.py`"
        )


def test_fixture_bundle_is_valid_and_internally_consistent() -> None:
    def load(name: str) -> dict:
        return json.loads((BUNDLES / "fixture" / name).read_text(encoding="utf-8"))

    index = c.BundleIndex.model_validate(load("index.json"))
    assert index.synthetic is True
    findings = c.FindingsFile.model_validate(load(index.files["findings"])).findings
    decisions = c.DecisionsFile.model_validate(load(index.files["decisions"]))
    the_map = c.MapFile.model_validate(load(index.files["map"]))

    assert [f.priority.rank for f in findings] == list(range(1, len(findings) + 1))
    decision_ids = {d.id for d in decisions.decisions}
    assert {f.decision_id for f in findings if f.decision_id} <= decision_ids
    assert {check.decision_id for check in decisions.checks} <= decision_ids
    node_ids = {n.id for n in the_map.nodes}
    assert set(the_map.module_order) <= node_ids
    assert all(e.src in node_ids and e.dst in node_ids for e in the_map.edges)
    for finding in findings:
        evidence_ids = {e.id for e in finding.evidence}
        if finding.judgement:
            assert {cite.evidence_id for cite in finding.judgement.citations} <= evidence_ids
