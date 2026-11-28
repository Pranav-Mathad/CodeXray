"""Principle 4 (spec.md §2): no language or project names in the engine.

The sponsors asked for a language-independent tool. Anything specific to a language or
a project is data in `src/codexray/settings/*.yaml`, `repos.yaml` or `rules/`. This test
reads the banned names from that data and fails if one appears in engine code.

If it fails on your change, move the name into a settings file and read it from there.
"""

from __future__ import annotations

import re
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
ENGINE = ROOT / "src" / "codexray"


def _banned_names() -> set[str]:
    grammars = yaml.safe_load((ENGINE / "settings" / "grammars.yaml").read_text())
    names = {entry["language"] for entry in grammars["by_extension"].values()}
    for repo in yaml.safe_load((ROOT / "repos.yaml").read_text())["repos"]:
        names.add(repo["id"])
        names.update(re.split(r"[/\-_]", repo["name"]))
    # Too short or too generic to be a meaningful match.
    return {name.lower() for name in names if len(name) >= 3 and name.lower() != "server"}


def test_engine_code_names_no_language_or_project() -> None:
    banned = _banned_names()
    assert {"java", "php", "artemis", "shopware"} <= banned
    pattern = re.compile(r"(?<![a-z])(" + "|".join(sorted(map(re.escape, banned))) + r")(?![a-z])")

    hits = []
    for path in sorted(ENGINE.rglob("*")):
        if path.suffix not in {".py", ".sql"}:
            continue
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
            for match in pattern.finditer(line.lower()):
                hits.append(f"{path.relative_to(ROOT)}:{number}: '{match.group(1)}'")

    assert not hits, "language or project name in engine code:\n" + "\n".join(hits)
