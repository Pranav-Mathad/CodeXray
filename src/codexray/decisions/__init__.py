"""Decision registry and AI job A. Command: `codexray decisions propose`.

Spec: spec.md §8.1, §9.1.

Collects decision sources (architecture tests, import bans, decision documents, rule
files for AI agents), has job A propose one rule per source in one of four fixed
shapes, adds the measured-habit and built-in decisions, and writes a rules file a person
reviews. Only reviewed rules can produce a finding.

Reads:   repository files at END; the map (Stage 3) for measured habits.
Writes:  decisions.yaml in the run folder; the reviewed copy is kept in rules/<repo_id>.yaml.
Settings: settings/analyze.yaml (authority, habit), settings/judge.yaml (job A).
AI:      job A, one source at a time. The measured-habit and built-in decisions need none.

Record: core.contracts.Decision.
"""

from typing import Any

from codexray.core.errors import NotBuiltYet
from codexray.core.runs import RunPaths

LANE = "decisions"
SPEC = "§8.1, §9.1"


def run(run: RunPaths, settings: dict[str, Any]) -> None:
    """Entry point called by the command line. Safe to re-run."""
    raise NotBuiltYet(LANE, SPEC, "collect decision sources and propose rules")
