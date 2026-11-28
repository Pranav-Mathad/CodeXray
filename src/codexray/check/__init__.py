"""Per-change check. Command: `codexray check <base>..<head>`.

Spec: spec.md §11.5.

Lists which decisions a proposed change breaks, with lines. It is the same two-snapshot
comparison as the bonus, run on the two ends of a change.

Reads:   the repository at <base> and <head>; rules/<repo_id>.yaml.
Writes:  a list of broken decisions to standard output.
AI:      none.
"""

from typing import Any

from codexray.core.errors import NotBuiltYet
from codexray.core.runs import RunPaths

LANE = "check"
SPEC = "§11.5"


def run(run: RunPaths, base: str, head: str, settings: dict[str, Any]) -> None:
    """Entry point called by the command line. Safe to re-run."""
    raise NotBuiltYet(LANE, SPEC, "list the decisions a change breaks")
