# CodeXray

CodeXray reads a large codebase and answers one question:

> Are the architecture decisions of this project being kept, and where are they not?

It is our entry for the CHECK24 track of hackaTUM 2026, "Visualise and judge a codebase".
The full specification is [spec.md](spec.md).

Detection, counting and ranking are done by ordinary code from the Git history and the
source files. Every finding cites the commit, file and lines behind it.

## Status

| Part | State |
|---|---|
| Stage 1, `ingest`: history, snapshots, line origin, pull requests | Works on all three repositories |
| Stage 2, `parse`: reading and linking files | Works on all three repositories |
| Stage 3, `model`: the map of modules per snapshot | Works on all three repositories |
| Stage 5, `analyze`: decisions, finding types, before and after | Works on all three repositories |
| Stage 7, `report`: ranking, `findings.json`, the web bundle | Works on all three repositories |
| Web app: Decisions, Structure grid, Close-up, Code, Before and after, Size, Report | Works on the three bundles in `web/public/bundles/` |
| Stage 6, `judge`: AI text for the shown findings | Works with `LLM_API_KEY` set; answers are cached in the run folder, so a re-run makes no call |
| `decisions propose`: rules proposed from written decision documents | Works with `LLM_API_KEY` set; writes `proposals.yaml` for review, and the reviewed rules are in `rules/` |
| `check <base>..<head>`: decisions a change breaks | Works; lists each broken decision with file and line, and exits 1 when there is one |
| Stability table (spec.md §11.3) | `make robustness REPO=<id>` after `report` measures it (13 to 21 minutes per repository on 4 cores) and rebuilds the report |
| Emerging-hotspots list (spec.md §12.2) | Filled on all three repositories; the Report screen lists up to 25 files, highest z first |

The results in this repository were made without AI calls: the finding text is the fixed
sentences built from the facts.

## Prerequisites

- [uv](https://docs.astral.sh/uv/). It installs Python 3.12 (`.python-version`) and the
  Python packages.
- Node 22.12 or newer, the minimum the web build tool (Vite) states.
- git.
- Disk: per repository, a clone of 0.2 to 0.6 GB in `repos/` and a run folder of 0.6 to
  1.1 GB in `runs/`; about 4 GB for all three.
- Time: a whole run took 4.7 minutes on Artemis, 9.2 on Shopware and 4.7 on Graylog on a
  10-core laptop, with the clone already in `repos/`. Downloading the clone comes on top
  and was not measured.

```sh
make setup      # uv sync, then npm ci in web/
make check      # lint, Python tests, web typecheck, web tests, web build
```

## Reproduce one repository from scratch

Artemis:

```sh
uv run codexray ingest https://github.com/ls1intum/Artemis.git --id artemis
uv run codexray parse   --repo artemis
uv run codexray model   --repo artemis
uv run codexray analyze --repo artemis
uv run codexray report  --repo artemis
make bundle REPO=artemis    # copy the run's bundle into web/public/bundles/artemis
make web                    # the web app at http://localhost:5173
```

The other two take the same commands with their own URL and id:

| id | URL |
|---|---|
| `shopware` | `https://github.com/shopware/shopware.git` |
| `graylog` | `https://github.com/Graylog2/graylog2-server.git` |

- `ingest` clones into `repos/<id>/` and pins the repository to the commit in
  [repos.yaml](repos.yaml). Every later step uses that commit, never the newest one.
- Output goes to `runs/<id>/<END_SHA>/<params_hash>/` (spec.md §4.3). `runs/` and
  `repos/` are not committed.
- A second run with the same commit and settings writes the same bytes. Compare two run
  folders with `shasum -a 256`.
- Pull-request descriptions are fetched from GitHub only with a token in the
  `GITHUB_TOKEN` environment variable (named in `src/codexray/settings/repository.yaml`).
  Without it the run is complete, the `prs` table is empty, and `manifest.json` differs in
  its `coverage.prs` part. A later `ingest` with the token set fetches the missing pull
  requests into the same run.
- `uv run codexray --help` lists every command. Every step is safe to re-run.

## Where the results are

- [`results/<id>/`](results/): `findings.json`, `manifest.json` and `decisions.yaml` of
  each run, copied byte for byte. [results/README.md](results/README.md) says what each
  file is.
- `web/public/bundles/<id>/`: the files the web app loads for each repository. Run
  `make web` to browse them.

| Repository | Pinned commit | Whole run | Findings at END | Decisions | Bundle on disk |
|---|---|---|---|---|---|
| ls1intum/Artemis | `d8fc451` | 4.7 min | 257 | 16 | 43 MB |
| shopware/shopware | `ec8b714` | 9.2 min | 199 | 1 | 33 MB |
| Graylog2/graylog2-server | `4912933` | 4.7 min | 220 | 1 | 31 MB |

Each repository has 10 findings in the list to fix first.

## Token usage per analysis

| Repository | AI calls | Tokens in | Tokens out | Cost |
|---|---|---|---|---|
| ls1intum/Artemis | 0 | 0 | 0 | $0 |
| shopware/shopware | 0 | 0 | 0 | $0 |
| Graylog2/graylog2-server | 0 | 0 | 0 | $0 |

No AI call was made: the AI jobs (`judge` and `decisions propose`) are not built on this
branch, and the report is complete without AI text.

## Limits

- Shopware and Graylog have one decision each, the built-in "production code does not
  depend on test code": no folder role met the settings for a measured habit there
  (`habit` in `src/codexray/settings/analyze.yaml`), and decisions from written documents
  need `decisions propose`, which is not built.
- The before-and-after view describes what changed. With three repositories and no
  comparison group it does not show cause.
- AI markers are a minimum: tools can be set to leave none. Code without an explicit
  marker is "no AI signal".
- Line origin is the last change to touch a line, which is not always the change that
  first wrote it.
- Linking accuracy is agreement with separate comparison linkers, not with a compiler.
  Links made while the program runs (computed paths, settings files, reflection) are not
  seen.
- Thresholds and ranking weights are judgements, kept in `src/codexray/settings/`.
- Every run writes its own limits into `manifest.json` and the Report screen.

## Layout

```
spec.md                  the specification: single source of truth
PRODUCT.md               who the web app is for and how it should speak
src/codexray/
  core/                  shared by every stage; changes are contract changes
    contracts.py           the records that cross lane boundaries
    schema/*.sql           database tables, one file per stage
    runs.py  db.py  settings.py
  settings/*.yaml        every threshold and weight, starting from the spec's "(initial)" values
  repository/ parse/ model/ decisions/ analyze/ judge/ report/ check/
                         one package per lane; each __init__.py is that lane's brief
  cli.py                 the command line
tests/                   Python tests; conftest.py builds a small repository to test on
schemas/                 JSON Schema generated from contracts.py
rules/                   reviewed decisions per analysed repository
repos.yaml               the three repositories and their pinned commits
results/                 findings, manifest and decisions of each repository's run
web/                     the static web app (React, Vite, TypeScript)
  public/bundles/        the bundles it loads: the three repositories and two synthetic fixtures
probes/                  measurement scripts behind the spec's numbers; kept as measured
docs/research/           the team's research documents and starter kits
docs/sponsor/            the sponsor deck and judging hints
```

The AI steps, once built, read the gateway key from the `LLM_API_KEY` environment
variable. Copy `.env.example` to `.env`; never put the key in a file that is committed.

## Working in parallel

[CONTRIBUTING.md](CONTRIBUTING.md) lists the lanes, what each one reads and writes, and
the rule for changing something another lane depends on. [TEAM_RULES.md](TEAM_RULES.md)
holds the team's working rules.
