# Rules for AI coding agents working in this repository

CodeXray reads a large codebase and reports whether its architecture decisions are being
kept. The specification is `spec.md`; it wins over anything you assume. `CONTRIBUTING.md`
lists the lanes and the shared files. The team's working rules are in `TEAM_RULES.md` and
apply to you:

@TEAM_RULES.md

## Commands

```sh
make setup       # install everything
make check       # lint, Python tests, web typecheck, web tests, web build
make contracts   # after any change to src/codexray/core/contracts.py
uv run codexray --help
```

## Rules that are easy to break

1. **No language or project names in `src/codexray/**/*.py` or `*.sql`.** Not in code, not
   in comments. They belong in `src/codexray/settings/*.yaml`, `repos.yaml` or `rules/`.
   `tests/test_engine_neutral.py` enforces this.
2. **Detection, counting and ranking are never done by an AI model.** The model reads
   prose and writes prose, in the three jobs of spec.md §8.1 and nowhere else.
3. **Every stored fact has an evidence record** (spec.md §4.4). If you cannot name the
   commit, file and lines, do not store the fact.
4. **Output must be identical on a second run.** Sort before writing. No timestamps of
   "now", no random order, no absolute paths. Write JSON with `core.runs.write_json`.
5. **Every row is keyed by repo and snapshot commit.** Never assume the snapshot is the
   newest one.
6. **Thresholds and weights go in `settings/`, not in code.** The spec marks them
   "(initial)" because they will be tuned.
7. **Do not invent results.** There are no real findings yet. Example data must be
   plainly synthetic, like the bundle in `web/public/bundles/fixture/`.
8. **Never write the gateway key anywhere.** It is read from `LLM_API_KEY`.
9. **Stay in your lane's folder.** A change to `src/codexray/core/` affects everyone:
   follow "Changing a contract" in `CONTRIBUTING.md`.

## Wording in anything a user reads

Calm and factual. State limits. Never rank or blame individual developers. Code without an
explicit AI marker is "no AI signal", never "written by a human". Do not write "AI caused"
or "X% AI-written" (spec.md §12.4).

## Web app

The visual direction is in `.impeccable/surfaces/prototype-codexray-demo.md`. Vermilion
(`--against-decision`) marks code that goes against a decision and is used for nothing
else. The app loads static files only and never calls a model.
