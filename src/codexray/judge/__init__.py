"""Stage 6: AI jobs B and C, and fix simulation. Command: `codexray judge`.

Spec: spec.md §8.

Writes the prose for findings the report will show (job B) and one-line module
descriptions (job C), and simulates fixes on a copy of the map. The AI never detects,
counts or ranks, and the report must stay complete with zero AI calls: every finding
type has a template sentence built from facts alone (spec.md §8.7).

Reads:   candidate_findings, nodes, edges; code slices by blob_sha.
Writes:  judgements/ (one cached response per cache key), usage.json,
         simulation_batch.json.
Settings: settings/judge.yaml.
AI:      jobs B and C through the gateway. The key comes from the environment only.

Every response goes through the checks in spec.md §8.4 before any of it is stored.
Records: core.contracts.Judgement, Simulation, BatchSimulation, UsageEntry.

Starting point: probes/gateway_check.py.
"""

from typing import Any

from codexray.core.errors import NotBuiltYet
from codexray.core.runs import RunPaths

LANE = "judge"
SPEC = "§8"


def run(run: RunPaths, settings: dict[str, Any]) -> None:
    """Entry point called by the command line. Safe to re-run."""
    raise NotBuiltYet(LANE, SPEC, "AI text for shown findings, and fix simulation")
