"""Stage 3: Model. The nested map. Command: `codexray model`.

Spec: spec.md §7.

Builds one connected, nested map per snapshot, with IDs that stay the same across dates
so two dates can be compared.

Reads:   snapshot_files, path_map (Stage 1); links and the per-file tables (Stage 2).
Writes:  nodes and edges (core/schema/03_model.sql).
Settings: settings/model.yaml.
AI:      none.

Done when (spec.md §7.4):
  - the roll-up check passes at every level (a module link equals the sum of its contents);
  - IDs for unchanged things are identical across two snapshots of the same repo.

Starting point: probes/model_probe.py.
"""

from typing import Any

from codexray.core.errors import NotBuiltYet
from codexray.core.runs import RunPaths

LANE = "model"
SPEC = "§7"


def run(run: RunPaths, settings: dict[str, Any]) -> None:
    """Entry point called by the command line. Safe to re-run."""
    raise NotBuiltYet(LANE, SPEC, "build the nested map per snapshot")
