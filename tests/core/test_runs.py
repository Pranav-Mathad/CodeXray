from __future__ import annotations

from pathlib import Path

import pytest

from codexray.core import runs
from codexray.core.errors import CodeXrayError

SHA = "d8fc4519563de28366e80edd77d2020a2c7a5157"
HASH = "a" * 64


def test_layout_matches_the_spec(tmp_path: Path) -> None:
    run = runs.run_paths(tmp_path, "demo", SHA, HASH)
    assert run.root == tmp_path / "demo" / SHA / HASH
    assert run.db.name == "codexray.duckdb"
    assert {p.name for p in (run.manifest, run.usage, run.findings)} == {
        "manifest.json",
        "usage.json",
        "findings.json",
    }
    assert not run.root.exists(), "building paths must not touch the disk"


@pytest.mark.parametrize(
    ("repo_id", "sha", "params_hash"),
    [("Has/Slash", SHA, HASH), ("demo", "HEAD", HASH), ("demo", SHA[:7], HASH), ("demo", SHA, "x")],
)
def test_bad_run_keys_are_refused(repo_id: str, sha: str, params_hash: str, tmp_path: Path) -> None:
    with pytest.raises(CodeXrayError):
        runs.run_paths(tmp_path, repo_id, sha, params_hash)


@pytest.mark.parametrize(
    ("url", "expected"),
    [
        ("https://example.com/Org/Some-Repo.git", "some-repo"),
        ("https://example.com/org/repo/", "repo"),
        ("git@example.com:org/Repo.git", "repo"),
        ("/local/path/to/thing", "thing"),
    ],
)
def test_repo_id_from_url(url: str, expected: str) -> None:
    assert runs.derive_repo_id(url) == expected


def test_canonical_json_ignores_key_order() -> None:
    assert runs.canonical_json({"b": 1, "a": [2, 1]}) == runs.canonical_json({"a": [2, 1], "b": 1})
    assert runs.canonical_json({"a": "ü"}).endswith("\n")
    with pytest.raises(ValueError):
        runs.canonical_json({"a": float("nan")})


def test_params_hash_is_stable_and_sensitive() -> None:
    base = dict(
        git_flags=["-M", "--first-parent"],
        tool_versions={"git": "2.51.1", "tree-sitter": "0.27.0"},
        settings_text="a: 1\n",
        rules_text="",
    )
    first = runs.compute_params_hash(**base)
    assert first == runs.compute_params_hash(**base)
    assert len(first) == 64
    reordered_tools = base | {"tool_versions": {"tree-sitter": "0.27.0", "git": "2.51.1"}}
    assert runs.compute_params_hash(**reordered_tools) == first
    for change in (
        {"git_flags": ["--first-parent", "-M"]},
        {"tool_versions": {"git": "2.51.2", "tree-sitter": "0.27.0"}},
        {"settings_text": "a: 2\n"},
        {"rules_text": "- id: x\n"},
    ):
        assert runs.compute_params_hash(**(base | change)) != first


def test_current_run_pointer_round_trip(tmp_path: Path) -> None:
    with pytest.raises(CodeXrayError, match="ingest"):
        runs.current_run(tmp_path, "demo")
    run = runs.run_paths(tmp_path, "demo", SHA, HASH)
    runs.set_current(run)
    assert runs.current_run(tmp_path, "demo") == run


def test_write_json_leaves_no_temporary_file(tmp_path: Path) -> None:
    target = tmp_path / "deep" / "out.json"
    runs.write_json(target, {"b": 1, "a": 2})
    assert target.read_text() == '{\n  "a": 2,\n  "b": 1\n}\n'
    assert [p.name for p in target.parent.iterdir()] == ["out.json"]
