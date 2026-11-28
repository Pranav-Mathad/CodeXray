"""Stage 5: Analyze. Command: `codexray analyze`.

Spec: spec.md §9, §12.

Checks every reviewed decision against the map, finds where the architecture is under
pressure, and measures change over time. All of it is queries and arithmetic.

Reads:   nodes, edges (Stage 3); commits, file_changes (Stage 1); decisions.yaml.
Writes:  the tables in core/schema/05_analyze.sql.
Settings: settings/analyze.yaml.
AI:      none.

The bonus is this stage run on two snapshots and compared (spec.md §12): nothing here
may assume the snapshot is END.

Done when (spec.md §9.7):
  - every gate has been checked on all three repos and no finding type is tuned to one;
  - history-based types have been run with full history on all three.

Starting point: probes/stage5_probe.py, probes/recheck_probe.py,
docs/research/kits/track_c_kit.zip.
"""

from typing import Any

from codexray.core.errors import NotBuiltYet
from codexray.core.runs import RunPaths

LANE = "analyze"
SPEC = "§9, §12"


def run(run: RunPaths, settings: dict[str, Any]) -> None:
    """Entry point called by the command line. Safe to re-run."""
    raise NotBuiltYet(LANE, SPEC, "check decisions, find pressure points, compute drift")
