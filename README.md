# CodeXray

CodeXray checks whether a codebase still keeps its own architecture decisions. Code finds
and ranks the exceptions; AI only explains them. Every claim links to a commit, file and
line.

Built at hackaTUM 2026 for the CHECK24 track "Visualise and judge a codebase".
[Devpost submission](https://devpost.com/software/code-xray) ·
[Specification](spec.md)

## What it does

CodeXray reads a Git repository at 14 dates, from January 2024 to the pinned commit of
November 2026, and answers one question:

> Are the architecture decisions of this project being kept, and where are they not?

- **Decisions come from the project itself.** Its architecture tests and import bans, its
  decision documents and agent rule files, and habits the code measurably follows (at
  least 50 links between two folder roles, at least 95% of them in one direction). A model
  proposes a rule from each source and a person reviews it before it can produce a
  finding; habits and the built-in rule are computed. Artemis has 49 decisions, Shopware
  66, Graylog 3.
- **A short list to fix first.** Seven finding types, ranked by arithmetic alone:

  `priority = authority × (0.4 breach + 0.4 reach + 0.2 change pressure) × ease`

  The report opens on the top 10. Artemis has 257 findings, Shopware 213, Graylog 221.
- **One click to the evidence.** Each of the 691 findings cites the pinned commit and at
  least one file and line; the three runs hold 8,623 evidence records in all.
- **Try the fix.** A proposed fix is replayed on a copy of the module dependency graph:
  119 fixes were simulated across the three repositories. On Artemis, applying 8
  cheap-loop fixes together takes the simulation's count of module loops from 304 to 285
  with no new exceptions.
- **Stable results.** A second run with the same commit and settings writes the same bytes.
  The ranking was tested five ways (spec.md §11.3), and at least 4 of the top 5 stayed in
  the top 5 in every test on all three repositories. With 5% of commits removed at random,
  the top 5 stayed the same on Artemis and Shopware and kept 4 of 5 on Graylog.
- **Before and after March 2025.** The code is compared before and after the date the
  sponsor set (2025-03-01), and each structural change is labelled planned or "no stated
  intent", with its evidence. On Artemis, links between modules rose 16.2% from April to
  July 2026; measured on the old module map, the same code rose 4.4%, so most of the jump
  came from a planned split. The view describes change; it does not show cause.
- **A check for CI.** `codexray check <base>..<head> --repo <id>` lists the decisions a
  change breaks, with file and line, and exits 1 when there is one.
- **Any public repository.** `codexray import <link>` runs every stage on a public
  repository and adds its report to the web app.

The model is used for three narrow reading and writing jobs and nothing else. For the three
committed runs, jobs B and C made 607 calls costing $6.36; job A, run once to propose the
rules, made 458 calls costing $6.14 (see
[Token usage per analysis](#token-usage-per-analysis)). Without a model the report is
complete, with fixed sentences built from the facts in place of AI text.

## How it works

Seven stages, as in the track brief. Only stage 6 calls a model.

| # | Stage | Command | What it does | Model |
|---|---|---|---|---|
| 1 | Repository | `ingest` | Mines the history, pins the commit, takes 14 snapshots, credits each line to the change that last touched it | No |
| 2 | Parse | `parse` | One language-neutral reader on tree-sitter; each unique file is read once and its imports and calls become links between files | No |
| 3 | Model | `model` | Modules and folder roles per snapshot, stored in DuckDB | No |
| 4 | Visualize | `make web` | A static React app: decisions, findings, module grid, close-up, code pane, before and after | No, it shows stored text |
| 5 | Analyze | `analyze` | Decision checks, seven finding types, drift, and the "same code, old layout" comparison | No |
| 6 | LLM judge | `decisions propose`, `judge` | Job A turns a written decision into a checkable rule for a person to review; job B judges a shown finding (three votes); job C describes a module in two sentences | Yes |
| 7 | Explain | `report` | Ranking, `findings.json` and the web bundle | No |

Adding a language is lines in `src/codexray/settings/grammars.yaml` and one dependency,
and `tests/test_engine_neutral.py` fails if a language or project name appears in engine
code. Every stored fact has an evidence record, every row is keyed by repository and
snapshot commit, and output is sorted before it is written.

## Results at a glance

| Repository | Main languages | Lines traced at END | Decisions (checkable) | Findings | Evidence records | AI calls, cost |
|---|---|---|---|---|---|---|
| ls1intum/Artemis | Java, TypeScript | 1,025,560 | 49 (25) | 257 | 2,944 | 163, $2.28 |
| shopware/shopware | PHP, JavaScript, TypeScript | 1,250,015 | 66 (9) | 213 | 3,276 | 247, $2.25 |
| Graylog2/graylog2-server | Java, TypeScript | 869,402 | 3 (3) | 221 | 2,403 | 197, $1.82 |

"Lines traced" counts the lines of production files at the pinned commit that were credited
to a landed change. The AI columns are jobs B and C for that run; job A is counted
separately below. The files behind every number are in [`results/`](results/).

## Built with

- **Pipeline:** Python 3.12 with uv, Typer, DuckDB, NetworkX, Pydantic, PyYAML, and
  tree-sitter with the Java, PHP, Python, JavaScript and TypeScript grammars. Ruff and
  pytest for checks.
- **Web app:** React 19, React Router, TypeScript, Vite, Tailwind CSS, elkjs,
  d3-hierarchy, d3-scale-chromatic, Shiki and lucide-react. Vitest, Testing Library and
  jsdom for tests.
- **Models:** `claude-opus-5-5` for jobs A and B and `claude-haiku-5-5` for job C,
  through the LLM gateway provided for the hackathon (`src/codexray/settings/judge.yaml`).

## Quick start

The committed bundles of the three repositories are enough to browse the results; no run
and no key are needed.

```sh
make setup      # uv sync, then npm ci in web/
make web        # the web app at http://localhost:5173
```

Open http://localhost:5173. The first page lists the three repositories; click one to
open it.

## Team

Aryan Nagbanshi, Pranav Mathad, Viraj Dalsania.

## Contents

- [What works](#what-works)
- [Prerequisites](#prerequisites)
- [Reproduce one repository from scratch](#reproduce-one-repository-from-scratch)
- [Import any public repository](#import-any-public-repository)
- [Where the results are](#where-the-results-are)
- [Token usage per analysis](#token-usage-per-analysis)
- [Stability of the ranking](#stability-of-the-ranking)
- [Web app](#web-app)
- [Limits](#limits)
- [Layout](#layout)
- [Working in parallel](#working-in-parallel)

## What works

| Part | State |
|---|---|
| Stages 1, 2, 3, 5 and 7 (`ingest`, `parse`, `model`, `analyze`, `report`) | Work on all three repositories |
| Stage 4, the web app: the tabs Report, Journeys, Findings (with finding detail), Map, Before and after, Approach, and the Decisions and Size screens | Works on the three bundles and the two synthetic fixtures in `web/public/bundles/`; Journeys only where a bundle has them (see [Web app](#web-app)) |
| Stage 6, `judge`: AI text for the shown findings | Works with `LLM_API_KEY` set; answers are cached in the run folder, so a re-run makes no call |
| `decisions propose`: rules proposed from written decision documents | Works with `LLM_API_KEY` set; writes `proposals.yaml` for review, and the reviewed rules are in `rules/` |
| `check <base>..<head>`: decisions a change breaks | Works; lists each broken decision with file and line, and exits 1 when there is one |
| `import` and `serve`: any public repository by link | Works; see [Import any public repository](#import-any-public-repository) |
| Stability table (spec.md §11.3) | Measured on all three repositories: `make robustness REPO=<id>` after `report` measures it and rebuilds the report |
| Emerging-hotspots list (spec.md §12.2) | Filled on all three repositories; the Before and after screen lists up to 25 files, highest z first (25 on Artemis, 18 on Shopware, 1 on Graylog) |

The results in this repository include AI text. On each repository `judge` judged the 25
highest-ranked findings of four types (broken rule, cheap loop, foundation depending on
features, overloaded class; `job_b.types` in `src/codexray/settings/judge.yaml`). 25, 24
and 25 of them (Artemis, Shopware, Graylog) have an AI claim and fix that passed every
check; the one on Shopware whose answers failed keeps the fixed sentence built from the
facts, as do all findings of the other types. Job C wrote 55, 122 and 88 module
descriptions that passed their checks. The calls are in
[Token usage per analysis](#token-usage-per-analysis).

## Prerequisites

- [uv](https://docs.astral.sh/uv/). It installs Python 3.12 (`.python-version`) and the
  Python packages.
- Node 22.22 or newer, the minimum that React Router states (CI uses Node 24).
- git.
- Disk: per repository, a clone of 0.2 to 0.6 GB in `repos/` and a run folder of 0.6 to
  1.1 GB in `runs/`. The stability step keeps a second run (END one month earlier) inside
  the run folder, which then holds 1.2 to 2.1 GB; about 6.5 GB for all three.
- Time, measured on the final runs on a 10-core machine with the clone already in
  `repos/`, while a second run of the same repository and other steps shared the machine:

  | Repository | `ingest` to `report` | `judge` | Stability step |
  |---|---|---|---|
  | ls1intum/Artemis | 6.9 min | 2.8 min | 12.2 min |
  | shopware/shopware | 16.8 min | 3.2 min | 14.1 min |
  | Graylog2/graylog2-server | 10.5 min | 2.1 min | 10.4 min |

  Downloading the clone comes on top and was not measured.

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
uv run codexray judge   --repo artemis   # AI text for the shown findings; needs LLM_API_KEY
make robustness REPO=artemis             # the stability table, then the report again
make bundle REPO=artemis                 # copy the run's bundle into web/public/bundles/artemis
make web                                 # the web app at http://localhost:5173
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
- `judge` reads the gateway key from the `LLM_API_KEY` environment variable. Without it,
  skip `judge`: the steps before it still give a complete report, with the fixed
  sentences built from the facts in place of AI text. `make robustness` makes no AI call.
- `make robustness` ends by running `report` again, so the report carries the AI text and
  the stability table. If you skip it, run `report` again after `judge`.
- The rules in `rules/<id>.yaml` are already reviewed and committed, so `decisions
  propose` (AI job A) is not part of a reproduction. It writes new proposals into the run
  folder for a person to review.
- `make bundle` replaces the whole folder `web/public/bundles/<id>/`. On Artemis that
  removes the hand-traced `journeys.json`, which no stage writes; restore it with
  `git checkout web/public/bundles/artemis/journeys.json`.
- `uv run codexray --help` lists every command. Every step is safe to re-run.

## Import any public repository

```sh
uv run codexray import https://github.com/<owner>/<name>   # every step, then the bundle
uv run codexray serve                                      # the app at http://127.0.0.1:8787
```

- `import` runs ingest, parse, model, analyze, judge and report, then does what
  `make bundle` does. `--id` sets the short id; an id that already belongs to another
  repository is refused.
- `judge` runs only when `LLM_API_KEY` is set; without it the report keeps the fixed
  sentences built from the facts, and the log says so.
- No decisions are proposed for an imported repository, because a person reviews proposed
  rules first (spec.md §8.1). Its report checks the computed decisions and the pressure
  points. Rules reviewed later go in `rules/<id>.yaml` and the next import uses them.
- `serve` serves the built app (`cd web && npm run build`) and the bundles as they are on
  disk, and adds a box on the first page to start an import from a link and follow its
  steps. It listens on 127.0.0.1 only and runs one import at a time. With `make web`
  running instead, the development server sends the box's requests to `serve`.
- The app itself still loads static files only and never calls a model. On a static host
  there is no `serve`, and the import box is not shown.

## Where the results are

- [`results/<id>/`](results/): `findings.json`, `manifest.json`, `decisions.yaml`,
  `usage.json`, `robustness.json` and `ARCHITECTURE_RULES.md` of each run, copied byte for
  byte, and the job A files `usage_job_a.json`, `proposals.yaml` and `proposals.json`.
  [results/README.md](results/README.md) says what each file is.
- `web/public/bundles/<id>/`: the files the web app loads for each repository. Run
  `make web` to browse them.

| Repository | Pinned commit | Findings at END | Decisions | From `rules/<id>.yaml` | Checkable by machine | Bundle on disk |
|---|---|---|---|---|---|---|
| ls1intum/Artemis | `d8fc451` | 257 | 49 | 33 | 25 | 43 MB, 2,371 files |
| shopware/shopware | `ec8b714` | 213 | 66 | 65 | 9 | 33 MB, 2,348 files |
| Graylog2/graylog2-server | `4912933` | 221 | 3 | 2 | 3 | 32 MB, 2,564 files |

Each repository has 10 findings in the list to fix first. Besides the reviewed rules,
Artemis has 15 measured habits, and all three have the built-in decision "production code
does not depend on test code". A decision that is written but not checkable by machine
(24 on Artemis, 57 on Shopware) is listed with its source and gives no finding. The
Artemis bundle's file count includes its hand-traced `journeys.json`.

## Token usage per analysis

The ledger of every AI call the gateway answered for these three runs, summed from
`results/<id>/usage.json`. The Approach screen shows the same rows. Job B writes the claim
and fix for the 25 judged findings (three votes per finding, and one more call for a vote
whose answer fails a check that allows a retry); job C writes a two-sentence description
of each module.

| Repository | Job | Model | Calls | Input tokens | Prompt-cache reads | Output tokens | Cost |
|---|---|---|---|---|---|---|---|
| ls1intum/Artemis | B | `claude-opus-5-5` | 90 | 247,068 | 136,983 | 63,844 | $2.27 |
| | C | `claude-haiku-5-5` | 73 | 75,335 | 63,116 | 14,617 | $0.02 |
| | Total | | 163 | 322,403 | 200,099 | 78,461 | $2.28 |
| shopware/shopware | B | `claude-opus-5-5` | 101 | 237,444 | 152,994 | 63,843 | $2.23 |
| | C | `claude-haiku-5-5` | 146 | 76,716 | 138,448 | 30,091 | $0.03 |
| | Total | | 247 | 314,160 | 291,442 | 93,934 | $2.25 |
| Graylog2/graylog2-server | B | `claude-opus-5-5` | 91 | 190,241 | 158,331 | 51,983 | $1.80 |
| | C | `claude-haiku-5-5` | 106 | 65,437 | 107,908 | 20,944 | $0.02 |
| | Total | | 197 | 255,678 | 266,239 | 72,927 | $1.82 |
| All three | | | 607 | 892,241 | 757,780 | 245,322 | $6.36 |

- Input tokens are fresh input plus tokens written to the prompt cache. Tokens read from
  the prompt cache are counted apart and not priced. The cost is worked out from these
  counts at the prices in `src/codexray/settings/judge.yaml`; it is not taken from a bill.
- Not in this table: AI job A. The rules in `rules/<id>.yaml` were proposed by `decisions
  propose` in an earlier run and then reviewed by a person. That run's ledger is in
  `results/<id>/usage_job_a.json`: 458 calls in all (Artemis 59, Shopware 393, Graylog 6),
  1,083,824 input and 90,402 output tokens, $6.14. See `results/README.md`.
- A re-run of `judge` answers from the cache in the run folder (`judgements/cache/`) and
  makes no call; the ledger counts only calls the gateway answered, so it does not grow.
  The stability step makes no AI call.
- A finding without an AI answer that passed every check shows the fixed sentence built
  from the facts, marked as computed. Without `judge` the report is complete with those
  sentences (spec.md §8.7).

## Stability of the ranking

`make robustness REPO=<id>` runs the five tests of spec.md §11.3 and writes
`robustness.json`; the Approach screen shows the same rows. Each cell says how many of the
top 5 and of the top 10 are still in the top 5 and top 10 under the test.

| Test | Artemis top 5 | Artemis top 10 | Shopware top 5 | Shopware top 10 | Graylog top 5 | Graylog top 10 |
|---|---|---|---|---|---|---|
| Identical re-run | 5 | 10 | 5 | 10 | 5 | 10 |
| Fresh AI run | 5 | 10 | 5 | 10 | 5 | 10 |
| 5% of commits removed, fixed seed | 5 | 9 | 5 | 10 | 4 | 10 |
| End date moved back one month | 4 | 7 | 4 | 6 | 5 | 9 |
| Each weight changed by 20% | 5 | 8 | 4 | 8 | 4 | 9 |

- The target, at least 4 of the top 5 unchanged under each test, is met in every test on
  all three repositories.
- Identical re-run: the findings came out byte for byte the same, and every analyze table
  had the same fingerprint.
- Fresh AI run: the ranking with the stored AI answers against the ranking without them.
  The AI cannot move a finding, so this row is 5 of 5 and 10 of 10 by design. Beside it,
  the agreement of the separate votes: all votes agreed on 17 of 25 judged findings on
  Artemis (66 of 74 votes match the verdict), on 22 of the 24 with an AI answer on
  Shopware (69 of 72) and on 22 of 25 on Graylog (70 of 73).
- The step took 12.2 minutes on Artemis, 14.1 on Shopware and 10.4 on Graylog on a
  10-core machine while other runs shared it.

## Web app

The web app shows one report per repository from the files in `web/public/bundles/`. It
loads static files only: it needs no server of its own and never calls an AI model. Every
AI sentence it shows was written by `judge` and stored in the bundle, and carries an "AI"
badge; everything else is marked as computed.

```sh
make web                                    # development server at http://localhost:5173
cd web && npm run build && npm run preview  # build the static app into web/dist and serve it
```

`web/dist` works offline and from any static host, opened at its `index.html`: every view
lives after the `#` of the address. `make bundle REPO=<id>` copies a run's bundle into
`web/public/bundles/<id>/` and lists it in `web/public/bundles/index.json`; build again
to include it in `web/dist`.

The tabs of a repository are Report, Journeys, Findings, Map, Before and after, and
Approach, in that order. Decisions is reached from Report and Size from Map.

| Address (after `#`) | Screen |
|---|---|
| `/` | each analysed repository with its languages, the finding to fix first, its decisions by status and the share of links against the main dependency direction over time; the import box when served by `codexray serve`; how the pipeline works. The two synthetic fixtures are not listed here and open at their own address |
| `/r/<id>` | Report: a verdict naming the modules whose code goes against a decision and those at risk, from the top 10 findings; at a glance: findings, decisions still holding, measures worse since the comparison date, re-run stability, AI calls and cost |
| `/r/<id>/journeys` | Journeys: one user action followed stop by stop through the modules, each stop naming the code that runs there and linking to a ranked finding where the step is one. `?j=<journey>&s=<stop>`. A hand-traced sample, not produced by the pipeline, and the screen says so. Only the Artemis bundle has journeys (3); for any other repository the tab is hidden and the address opens the report |
| `/r/<id>/decisions` | Decisions, reached from Report: each checked decision with its conformance over time, and the written ones that cannot be checked |
| `/r/<id>/findings` | Findings: the ranked list and how the ranking is worked out |
| `/r/<id>/findings/<slug>` | one finding: the reading of the code, the cited lines, the simulation, the priority, and the journey stop where it appears, if any |
| `/r/<id>/map` | Map: the module grid. `?view=before\|now\|after`, `?cell=<src>,<dst>`, `?finding=<slug>`, `?fix=<slug>` |
| `/r/<id>/change` | Before and after: architectural drift, what changed in the structure (planned, or no stated intent, shown as "unexplained"), emerging hotspots, new links between modules, AI-generated risk per finding |
| `/r/<id>/trust` | Approach: coverage, limits, stability of the ranking, AI calls and their cost |
| `/r/<id>/size` | Size, reached from Map: lines by module and file, and where the new lines landed |

The repository cards on `/` open on Journeys, which falls back to the report when the
repository has none.

Some values show "not measured in this run" because the bundle does not carry them yet:

- the rules hash;
- the evidence behind the AI adoption date;
- the authority of a decision that no finding cites;
- the share of commits with an AI marker;
- the expected and found labels of module links;
- AI-marked changes against changes with no AI signal, by size band;
- agreement of the links, and of the file to module assignment, with the comparison
  linkers;
- the share of silent misses;
- the after-fixes grid recoloured for the real repositories: the simulation counts links
  between modules on a different basis from the grid, so its changes are listed but not
  drawn on it.

## Limits

- Shopware and Graylog have no measured habit: no folder role met the settings for one
  there (`habit` in `src/codexray/settings/analyze.yaml`). Their decisions are the
  reviewed rules from `rules/<id>.yaml` (65 and 2) and the built-in one.
- The "fresh AI run" stability row compares the ranking with and without the stored AI
  answers. It does not make a new call, so it does not show how the AI text would change
  on a run with the cache off.
- A simulated fix that leaves its target link on the map is shown as "Simulated: the link
  remains" (on the finding page, "Fix simulated: the link remains."), not as checked: 29
  of the 50 simulated fixes on Artemis, 1 of 19 on Shopware and 22 of 50 on Graylog.
- The simulation works on link counts between modules, and a move moves the whole
  declaring file. Of the 119 simulated fixes, 14 are fixes that remove a link (Artemis 8,
  Shopware 5, Graylog 1): the link is taken away by assumption, so they are shown as
  "Effect if the link is removed", not as checked. Another 26 (Artemis 4, Shopware 9,
  Graylog 13) changed nothing on the map and are shown as "Not simulated".
- The module-loop counts of the simulated fix batch are the simulation's own, on its set
  of module links, so they differ from the two-way dependencies yardstick.
- When the AI answer names no fix action (for example when it judges the link to be
  intended wiring), the finding shows "No improvement proposed." and the AI's fix text is
  not shown. In the list to fix first that is 2 of 10 findings on Artemis, 5 of 10 on
  Shopware and none on Graylog.
- The before-and-after view describes what changed. With three repositories and no
  comparison group it does not show cause.
- AI markers are a minimum: tools can be set to leave none. Code without an explicit
  marker is "no AI signal".
- Line origin is the last change to touch a line, which is not always the change that
  first wrote it.
- Linking accuracy is agreement with separate comparison linkers, not with a compiler.
  Links made while the program runs (computed paths, settings files, reflection) are not
  seen.
- The journeys on the Journeys screen are traced by hand for Artemis only. No stage
  produces them, and they are not checked against the run.
- The AI steps call the gateway at `gateway.base_url` in `src/codexray/settings/judge.yaml`,
  the one provided for the hackathon.
- Thresholds and ranking weights are judgements, kept in `src/codexray/settings/`.
- Every run writes its own limits into `manifest.json`; the Approach screen lists them.

## Layout

```
spec.md                  the specification: single source of truth
PRODUCT.md               who the web app is for and how it should speak
DESIGN.md                the web app's visual design: colours, type, components
src/codexray/
  core/                  shared by every stage; changes are contract changes
    contracts.py           the records that cross lane boundaries
    schema/*.sql           database tables, one file per stage
    runs.py  db.py  settings.py  errors.py
  settings/*.yaml        every threshold and weight, starting from the spec's "(initial)" values
  repository/ parse/ model/ decisions/ analyze/ judge/ report/ check/ importer/
                         one package per lane; each __init__.py is that lane's brief
  cli.py                 the command line
tests/                   Python tests; conftest.py builds a small repository to test on
schemas/                 JSON Schema generated from contracts.py
scripts/                 builds the synthetic fixture bundle (`make contracts`)
rules/                   reviewed decisions per analysed repository
repos.yaml               the three repositories and their pinned commits
results/                 findings, manifest, decisions, AI usage and stability of each repository's run
web/                     the static web app (React, Vite, TypeScript, Tailwind)
  src/App.tsx              the routes
  src/routes/              one file per screen: Landing, Overview (Report), Journeys,
                           Decisions, Findings, FindingDetail, MapPage, Change, Trust,
                           Size, NotFound; their parts in subfolders
  src/components/cx/       shared parts: header, map grid, close-up, code pane, badges,
                           journey player
  src/cx/                  the shapes the screens read, addresses, labels
  src/data/                the bundle loader, the adapter from bundle to screens, the
                           journeys loader and the import client
  scripts/                 contract types and the stored map layouts, run at bundle-build time
  public/bundles/          the bundles it loads: the three repositories and two synthetic fixtures
probes/                  measurement scripts behind the spec's numbers; kept as measured
docs/research/           the team's research documents and starter kits
docs/sponsor/            the sponsor deck and judging hints
```

The AI steps (`judge` and `decisions propose`) read the gateway key from the
`LLM_API_KEY` environment variable. Copy `.env.example` to `.env`; never put the key in a
file that is committed.

## Working in parallel

[CONTRIBUTING.md](CONTRIBUTING.md) lists the lanes, what each one reads and writes, and
the rule for changing something another lane depends on. [TEAM_RULES.md](TEAM_RULES.md)
holds the team's working rules.
