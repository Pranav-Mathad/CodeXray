from __future__ import annotations

from pathlib import Path

import pytest
from typer.testing import CliRunner

from codexray.cli import EXIT_NOT_BUILT, app
from codexray.core import runs

runner = CliRunner()
SHA = "d8fc4519563de28366e80edd77d2020a2c7a5157"


def test_help_lists_every_pipeline_command() -> None:
    result = runner.invoke(app, ["--help"])
    assert result.exit_code == 0
    for command in ("ingest", "parse", "model", "decisions", "analyze", "judge", "report", "check"):
        assert command in result.output


@pytest.fixture
def runs_dir(tmp_path: Path) -> Path:
    runs.set_current(runs.run_paths(tmp_path, "demo", SHA, "a" * 64))
    return tmp_path


# Delete a line here when its stage is built; the stage's own tests take over.
STUBS = [
    ["parse", "--repo", "demo"],
    ["model", "--repo", "demo"],
    ["decisions", "propose", "--repo", "demo"],
    ["analyze", "--repo", "demo"],
    ["judge", "--repo", "demo"],
    ["report", "--repo", "demo"],
    ["check", "main..feature", "--repo", "demo"],
]


@pytest.mark.parametrize("args", STUBS, ids=lambda a: " ".join(a[:2]))
def test_unbuilt_stage_says_so_and_points_at_the_spec(args: list[str], runs_dir: Path) -> None:
    result = runner.invoke(app, [*args, "--runs-dir", str(runs_dir)])
    assert result.exit_code == EXIT_NOT_BUILT
    assert "not built yet" in result.output and "spec.md §" in result.output


def test_unbuilt_ingest_says_so(tmp_path: Path) -> None:
    result = runner.invoke(
        app, ["ingest", "https://example.com/org/thing.git", "--runs-dir", str(tmp_path)]
    )
    assert result.exit_code == EXIT_NOT_BUILT


def test_stage_without_a_run_explains_what_to_do(tmp_path: Path) -> None:
    result = runner.invoke(app, ["parse", "--repo", "demo", "--runs-dir", str(tmp_path)])
    assert result.exit_code == 1
    assert "codexray ingest" in result.output


def test_check_needs_a_range(runs_dir: Path) -> None:
    result = runner.invoke(app, ["check", "main", "--repo", "demo", "--runs-dir", str(runs_dir)])
    assert result.exit_code == 1
    assert "<base>..<head>" in result.output


def test_contracts_export_writes_the_schema(tmp_path: Path) -> None:
    out = tmp_path / "schema.json"
    result = runner.invoke(app, ["contracts-export", "--out", str(out)])
    assert result.exit_code == 0
    assert '"CodeXrayContracts"' in out.read_text()
