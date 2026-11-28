"""Stage 2: Parse. The neutral reader and linker. Command: `codexray parse`.

Spec: spec.md §6.

Reads every unique file content once and works out which file uses which, with no
language-specific code. The only per-language input is settings/grammars.yaml.

Reads:   snapshot_files (Stage 1) and file contents by blob_sha.
Writes:  the tables in core/schema/02_parse.sql.
Settings: settings/parse.yaml, settings/grammars.yaml.
AI:      none.

Done when (spec.md §6.8):
  - the four gaps in §6.5 are closed or listed in the coverage record;
  - it runs on all three repos plus one small project in a fourth language;
  - the silent-miss check (§6.6) passes or reports a number on each.

Starting point: probes/neutral_probe.py and probes/universal_probe.py.
"""

from typing import Any

from codexray.core.errors import NotBuiltYet
from codexray.core.runs import RunPaths

LANE = "parse"
SPEC = "§6"


def run(run: RunPaths, settings: dict[str, Any]) -> None:
    """Entry point called by the command line. Safe to re-run."""
    raise NotBuiltYet(LANE, SPEC, "read files and link them per snapshot")
