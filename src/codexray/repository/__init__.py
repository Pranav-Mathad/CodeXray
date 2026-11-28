"""Stage 1: Repository. The history miner. Command: `codexray ingest <repo-url>`.

Spec: spec.md §5.

Turns a repository's history into clean, labelled tables. No code is interpreted here.

Reads:   a Git repository URL; pull requests and issues where the host offers them.
Writes:  the tables in core/schema/01_repository.sql, manifest.json, and the CURRENT
         pointer (core.runs.set_current) that later commands use to find the run.
Settings: settings/repository.yaml.
AI:      none.

Done when (spec.md §5.9):
  - it runs on all three repos with no hand-editing;
  - two runs produce identical tables (compare core.db.fingerprint);
  - any row can be followed to a commit or file on the host.

Starting point: docs/research/kits/stage1_starter_kit.zip, with the fixes listed at the
end of spec.md §5.9. tests/conftest.py builds a small repository to test against.
"""

from pathlib import Path
from typing import Any

from codexray.core.errors import NotBuiltYet
from codexray.core.runs import RunPaths

LANE = "repository"
SPEC = "§5"


def run(repo_url: str, repo_id: str, runs_dir: Path, settings: dict[str, Any]) -> RunPaths:
    """Entry point called by the command line. Safe to re-run."""
    raise NotBuiltYet(LANE, SPEC, "clone, pin and mine history")
