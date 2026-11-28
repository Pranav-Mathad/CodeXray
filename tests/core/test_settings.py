from __future__ import annotations

import importlib
from pathlib import Path

import pytest

from codexray.core import settings
from codexray.core.errors import CodeXrayError


def test_one_settings_file_per_stage() -> None:
    loaded = settings.load()
    assert set(loaded) == {
        "repository", "labels", "grammars", "parse", "model", "analyze", "judge", "report"
    }
    assert all(isinstance(value, dict) and value for value in loaded.values())


def test_values_the_spec_fixes() -> None:
    loaded = settings.load()
    assert loaded["repository"]["ai_evidence"]["sponsor_date"] == "2025-03-01"
    assert "--first-parent" in loaded["repository"]["git"]["log_args"]
    assert "-M" in loaded["repository"]["git"]["log_args"]
    weights = loaded["report"]["ranking"]["weights"]
    assert weights["S"] + weights["R"] + weights["P"] == pytest.approx(1.0)
    assert loaded["analyze"]["authority"]["enforced"] == 1.0


def test_every_listed_grammar_loads() -> None:
    """A wrong module or function name here would silently turn a language into history-only."""
    from tree_sitter import Language

    for extension, entry in settings.load()["grammars"]["by_extension"].items():
        module = importlib.import_module(entry["module"])
        grammar = Language(getattr(module, entry["function"])())
        assert grammar.node_kind_count > 0, extension


def test_override_replaces_one_file_and_changes_the_hash_text(tmp_path: Path) -> None:
    (tmp_path / "model.yaml").write_text("modules: {min_groups: 3}\n")
    loaded = settings.load(tmp_path)
    assert loaded["model"] == {"modules": {"min_groups": 3}}
    assert loaded["parse"] == settings.load()["parse"]
    assert settings.text_for_hash(tmp_path) != settings.text_for_hash()


def test_unknown_override_file_is_refused(tmp_path: Path) -> None:
    (tmp_path / "typo.yaml").write_text("a: 1\n")
    with pytest.raises(CodeXrayError, match="typo.yaml"):
        settings.load(tmp_path)
