"""Stage 7: Rank and explain. Command: `codexray report`.

Spec: spec.md §11.

Ranks findings by arithmetic alone, writes findings.json, builds the web bundle and
the exports. The AI has no influence on order.

Reads:   candidate_findings, decision_checks, yardsticks, module_order; judgements/.
Writes:  findings.json, robustness.json, web/ (index.json, findings.json,
         decisions.json, map.json), and the exports of spec.md §11.5.
Settings: settings/report.yaml.
AI:      none.

The web bundle is the contract with the web app. Its files are
core.contracts.BundleIndex, FindingsFile, DecisionsFile and MapFile;
web/public/bundles/fixture/ is a hand-made example the app already loads.
"""

from typing import Any

from codexray.core.errors import NotBuiltYet
from codexray.core.runs import RunPaths

LANE = "report"
SPEC = "§11"


def run(run: RunPaths, settings: dict[str, Any]) -> None:
    """Entry point called by the command line. Safe to re-run."""
    raise NotBuiltYet(LANE, SPEC, "rank findings, write findings.json and the web bundle")
