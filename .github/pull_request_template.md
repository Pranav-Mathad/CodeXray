## What this changes

<!-- One or two sentences. Name the lane and the spec section. -->

## Checks

- [ ] `make check` passes
- [ ] Every new fact carries its evidence: commit, file and lines, or the commits (spec.md §4.4)
- [ ] Output is sorted and has no clock time, so a second run gives the same bytes
- [ ] No language or project name in engine code; new starting values are in `settings/`
- [ ] If this touches `core/contracts.py`, `core/schema/` or `core/runs.py`: the team was
      told, and `make contracts` was run
