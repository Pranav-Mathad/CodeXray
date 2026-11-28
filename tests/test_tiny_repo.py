"""The test repository must be the same on every machine, or stage tests cannot pin values."""

from __future__ import annotations

import subprocess
from pathlib import Path

from conftest import build_tiny_repo


def test_same_commit_ids_on_every_build(tmp_path: Path) -> None:
    assert build_tiny_repo(tmp_path / "a") == build_tiny_repo(tmp_path / "b")


def test_history_has_the_cases_stage_one_must_handle(tiny_repo: Path) -> None:
    log = subprocess.run(
        [
            "git",
            "log",
            "--first-parent",
            "--format=%an|%cs|%(trailers:key=Co-authored-by,valueonly)",
        ],
        cwd=tiny_repo,
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    lines = [line for line in log.splitlines() if "|" in line]
    assert len(lines) == 6
    assert any(line.startswith("dependabot[bot]|") for line in lines)
    assert any("noreply@anthropic.com" in line for line in lines)
    dates = sorted(line.split("|")[1] for line in lines)
    assert dates[0] < "2025-03-01" < dates[-1]

    renames = subprocess.run(
        ["git", "log", "-M", "--diff-filter=R", "--name-status", "--format="],
        cwd=tiny_repo,
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    assert "shop/Cart.php" in renames and "shop/CartItems.php" in renames
