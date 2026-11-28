# CodeXray

CodeXray reads a large codebase and answers one question:

> Are the architecture decisions of this project being kept, and where are they not?

It is our entry for the CHECK24 track of hackaTUM 2026, "Visualise and judge a codebase".
The full specification is [spec.md](spec.md). Read §1 to §4 before writing code.

## Status

The repository is scaffolded. The shared parts work and are tested; the pipeline stages
and the screens are stubs waiting for their owners.

| Part | State |
|---|---|
| Shared records, run layout, database tables, settings | Working, tested |
| `codexray` command with all subcommands | Working; each stage reports "not built yet" |
| Stages 1, 2, 3, 5, 6, 7 and the per-change check | Stubs with a brief each |
| Web app shell, routing, bundle loader | Working against a synthetic fixture |
| The six screens | Decisions lists the fixture; the other five are placeholders |
| Results for the three repositories | None yet |

## Set up

You need [uv](https://docs.astral.sh/uv/), Node 22.12 or newer, and git.

```sh
make setup      # installs the Python and web dependencies
make check      # lint, Python tests, web typecheck, web tests, web build
```

## Run

```sh
uv run codexray --help
make web        # the web app at http://localhost:5173, showing the synthetic fixture
```

The pipeline is one command per step. Every step is safe to re-run.

| Command | Does | Stage |
|---|---|---|
| `codexray ingest <repo-url>` | Clone, pin, mine history, list files at every snapshot date | 1 |
| `codexray parse --repo <id>` | Read every unique file once; link files per snapshot | 2 |
| `codexray model --repo <id>` | Build the nested map per snapshot | 3 |
| `codexray decisions propose --repo <id>` | Collect decision sources; write a rules file for review | 6, job A |
| `codexray analyze --repo <id>` | Check decisions, find pressure points, compute drift | 5 |
| `codexray judge --repo <id>` | AI text for the findings that will be shown | 6 |
| `codexray report --repo <id>` | Rank, write `findings.json`, build the web bundle | 7 |
| `codexray check <base>..<head> --repo <id>` | Which decisions does this change break? | |

Output goes to `runs/<repo_id>/<END_SHA>/<params_hash>/` (spec.md §4.3). `runs/` is not
committed.

The AI steps read the gateway key from the `LLM_API_KEY` environment variable. Copy
`.env.example` to `.env`; never put the key in a file that is committed.

## Layout

```
spec.md                  the specification: single source of truth
PRODUCT.md               who the web app is for and how it should speak
src/codexray/
  core/                  shared by every stage; changes are contract changes
    contracts.py           the records that cross lane boundaries
    schema/*.sql           database tables, one file per stage
    runs.py  db.py  settings.py
  settings/*.yaml        every starting value the spec marks "(initial)"
  repository/ parse/ model/ decisions/ analyze/ judge/ report/ check/
                         one package per lane; each __init__.py is that lane's brief
  cli.py                 the command line
tests/                   Python tests; conftest.py builds a small repository to test on
schemas/                 JSON Schema generated from contracts.py
rules/                   reviewed decisions per analysed repository
repos.yaml               the three repositories and their pinned commits
web/                     the static web app (React, Vite, TypeScript)
probes/                  measurement scripts behind the spec's numbers; kept as measured
docs/research/           the team's research documents and starter kits
docs/sponsor/            the sponsor deck and judging hints
```

## Working in parallel

[CONTRIBUTING.md](CONTRIBUTING.md) lists the lanes, what each one reads and writes, and
the rule for changing something another lane depends on.
