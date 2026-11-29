# Results

The output of one full run of CodeXray on each of the three repositories, copied byte for
byte from the run folder `runs/<id>/<END_SHA>/<params_hash>/`. The web app's copy of each
run is in [`web/public/bundles/<id>/`](../web/public/bundles/).

| Folder | Repository | Pinned commit (`repos.yaml`) |
|---|---|---|
| `artemis/` | ls1intum/Artemis | `d8fc4519563de28366e80edd77d2020a2c7a5157` |
| `shopware/` | shopware/shopware | `ec8b7141762457f03741e59f85cb1eeb852b062d` |
| `graylog/` | Graylog2/graylog2-server | `4912933127e13ba7e84d74daef36f5c182af1320` |

## What each file is

| File | Holds |
|---|---|
| `findings.json` | Every finding at the pinned commit, ranked, with its evidence (commit, file and lines) and its priority. The first ten are the list to fix first. |
| `manifest.json` | The pinned commit, `params_hash`, tool and grammar versions, the settings in effect, what was read and what was not, and the limits of the run. |
| `decisions.yaml` | The decisions that were checked: measured habits and the built-in ones, with their source. |

## How to reproduce

From the repository root, for Artemis (the other two take their URL and id from
`repos.yaml`):

```sh
uv run codexray ingest https://github.com/ls1intum/Artemis.git --id artemis
uv run codexray parse   --repo artemis
uv run codexray model   --repo artemis
uv run codexray analyze --repo artemis
uv run codexray report  --repo artemis
```

`ingest` pins the repository to the commit in `repos.yaml`. The three files then sit in
`runs/artemis/<END_SHA>/<params_hash>/` and can be compared with the ones here
(`shasum -a 256`).

These runs fetched pull-request descriptions with a token in `GITHUB_TOKEN` (the variable
named in `src/codexray/settings/repository.yaml`). Without it the run is still complete,
the `prs` table is empty, and `manifest.json` differs in its `coverage.prs` part. A later
`ingest` with the token set fetches the missing pull requests into the same run.

## What is not here yet, and why

- **`usage.json`** (the AI usage ledger): no AI call was made for these results. The AI
  jobs (`codexray judge`, `codexray decisions propose`) are not built on this branch, so
  calls, tokens and cost are 0 for each repository and the finding text is the fixed
  sentences built from the facts. A hand-written ledger would be an invented result.
- **`robustness.json`** (the stability table): the stability stage is not merged yet.
- **`judgements/`**: there are no AI responses to cache.
- **`codexray.duckdb`**: 0.6 to 1.1 GB per repository. It is rebuilt by the commands above.
