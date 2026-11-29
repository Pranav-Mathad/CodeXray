# Results

The output of one full run of CodeXray on each of the three repositories, copied byte for
byte from the run folder `runs/<id>/<END_SHA>/<params_hash>/`. Each run went from `ingest`
to `report`, then `judge` (AI jobs B and C) and the stability step. The web app's copy of
each run is in [`web/public/bundles/<id>/`](../web/public/bundles/).

| Folder | Repository | Pinned commit (`repos.yaml`) |
|---|---|---|
| `artemis/` | ls1intum/Artemis | `d8fc4519563de28366e80edd77d2020a2c7a5157` |
| `shopware/` | shopware/shopware | `ec8b7141762457f03741e59f85cb1eeb852b062d` |
| `graylog/` | Graylog2/graylog2-server | `4912933127e13ba7e84d74daef36f5c182af1320` |

## What each file is

| File | Holds |
|---|---|
| `findings.json` | Every finding at the pinned commit, ranked, with its evidence (commit, file and lines), its priority, its judgement and its simulation result. The first ten are the list to fix first. A judgement with `status: "ai"` is AI text that passed every check; `status: "template"` is the fixed sentence built from the facts. |
| `manifest.json` | The pinned commit, `params_hash`, tool and grammar versions, the settings in effect, what was read and what was not, and the limits of the run. |
| `decisions.yaml` | The decisions that were checked: the reviewed rules from `rules/<id>.yaml`, measured habits and the built-in one, each with its source. |
| `usage.json` | The AI usage ledger: one entry per call the gateway answered (job, model, tokens, cost). The README sums it per job and model. |
| `robustness.json` | The stability table of spec.md §11.3: the five tests, the overlap of the top 5 and top 10 with the baseline, rank-biased overlap, and the vote agreement of the judged findings. |
| `ARCHITECTURE_RULES.md` | The reviewed decisions in plain sentences, each naming its source, for a rules file that AI coding agents read (spec.md §11.5). |
| `usage_job_a.json` | The ledger of AI job A (`decisions propose`): one entry per call the gateway answered while proposing the rules (model, tokens, cost). See below for which run made them. |
| `proposals.yaml` | What job A proposed, in the rules-file format, before review. `rules/<id>.yaml` is the reviewed version. |
| `proposals.json` | Every decision source job A read, with its outcome (checkable rule, written but not checkable, not about structure), and the dry run of each checkable proposal against the map. |

## How to reproduce

From the repository root, for Artemis (the other two take their URL and id from
`repos.yaml`):

```sh
uv run codexray ingest https://github.com/ls1intum/Artemis.git --id artemis
uv run codexray parse   --repo artemis
uv run codexray model   --repo artemis
uv run codexray analyze --repo artemis
uv run codexray report  --repo artemis
uv run codexray judge   --repo artemis   # needs LLM_API_KEY
make robustness REPO=artemis             # the stability table, then the report again
```

`ingest` pins the repository to the commit in `repos.yaml`. The files then sit in
`runs/artemis/<END_SHA>/<params_hash>/` and can be compared with the ones here
(`shasum -a 256`). Without `LLM_API_KEY`, skip `judge`: the report is complete with the
fixed sentences, and `findings.json` and `usage.json` differ from the ones here.

These runs fetched pull-request descriptions with a token in `GITHUB_TOKEN` (the variable
named in `src/codexray/settings/repository.yaml`). Without it the run is still complete,
the `prs` table is empty, and `manifest.json` differs in its `coverage.prs` part. A later
`ingest` with the token set fetches the missing pull requests into the same run.

## Where the job A files come from

The rules in `rules/<id>.yaml` were proposed once and then reviewed, so job A did not run
again for the runs above. `usage_job_a.json`, `proposals.yaml` and `proposals.json` come
from that earlier run, at the same pinned commit but with the settings before the
calibration of #70, so in a run folder with another `params_hash`:

| Repository | Job A calls | Tokens in | Tokens out | Cost (USD) |
|---|---|---|---|---|
| Artemis | 59 | 209,253 | 15,304 | 1.14 |
| Shopware | 393 | 835,329 | 73,644 | 4.81 |
| Graylog | 6 | 39,242 | 1,454 | 0.19 |

`usage_job_a.json` holds that run's job A entries unchanged. The same run's ledger on
Artemis also holds 93 job B and 73 job C calls (2.34 USD) from a test of `judge`; their
text is not the text shown here, so they are not included.

## What is not here, and why

- **`judgements/`**: the stored AI answers and the answer cache. The judgements that are
  shown are already in `findings.json` and the web bundle. Without the cache, `judge` on a
  fresh clone makes new calls, and the AI text can differ.
- **`simulation_batch.json`**: the batch of cheap-loop fixes; its result is in the web
  bundle's `report.json`.
- **`codexray.duckdb`** and the stability step's second run (`robustness/`): 0.6 to 1.1 GB
  each per repository. They are rebuilt by the commands above.
