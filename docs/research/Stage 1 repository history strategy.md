# Mine all history once, slice it later

Stage 1 should make a full clone of the default branch of **ls1intum/Artemis, Graylog2/graylog2-server and camunda/camunda**, and also mine keycloak/keycloak as a cheap hedge. It should pin one END_SHA per repo and mine the whole history once. On Artemis that took a **42 s clone and a 36 s `git log --raw --numstat -M` pass**, and limiting the pass to commits since 2024 saved only about 20%. So "how much history?" is a question of which downstream windows to use, not how much to download. The windows are: the trailing 12 months for hotspots (plus a 3-month "emerging" slice), 24 months for co-change coupling, **14 calendar snapshots per repo** for drift (the quarter starts from 2024-01-01 to 2026-10-01, the 2025-03-01 cut, and END), and PRE/POST/LATE windows plus a per-repo detected AI-adoption date for the bonus.

The finding with the biggest consequences is about timing. **In all four repos, commits with explicit AI attribution make up at most 3.4% of the sponsor's 12-month post-March-2025 window.** In Artemis, the change comes in **Dec 2025–Feb 2026**, with AGENTS.md, CLAUDE.md and the first Claude trailers. Before that, PRE and POST look alike (134 vs 117 commits/month). The LATE window shows median commit size up 4×. A two-snapshot comparison at March 2025 would therefore mostly measure change that has nothing to do with AI.

Artemis also grew from **719k to 1.76M non-blank lines** after the cut. Checks run for this report found no sign that moved, duplicated or template files cause it. A count with comments stripped is still missing, so do not use this as a headline yet. Stage 2 receives a manifest and snapshot file lists keyed by blob ID, which cuts Artemis parse work by 1.9×. Stage 1 takes about six person-hours and under 30 minutes of compute. Camunda keeps its slot only if a HEAD parse passes a tripwire by hour six.

## The recommended Stage 1 design fits in one table

Each row is backed by measurements on the real repositories (Artemis fully mined, the candidates screened from blobless clones) or by the cited literature. The sections that follow give the evidence.

| Decision | Recommendation |
|---|---|
| Repositories | Artemis (`develop`) + Graylog (`master`) + Camunda (`main`). Keycloak (`main`) is mined in Stage 1 as a hedge and parsed only if Camunda trips the size tripwire. |
| Pinning | One END_SHA per repo, recorded in a manifest. The HEADs measured on 2026-11-28 were Artemis `d8fc4519563d`, Graylog `4912933127e1`, Camunda `eb9caa6c2ba3` and Keycloak `94ec569eb1fb`. Re-pin at most once, at kickoff, and never during a run. |
| Acquisition | A full clone of the default branch (`--single-branch`, tags kept). No blobless, treeless or shallow clones. Hooks off, LFS smudge skipped, `commit-graph write --reachable --changed-paths`. Pre-clone before reaching the venue network. |
| History depth | The entire default-branch history, mined once. All windows are applied downstream from the cached tables. |
| Mining pass | `git -c diff.renameLimit=10000 -c core.quotepath=off log -z --raw --numstat -M <END_SHA>`. Camunda (merge queue) also gets `--first-parent --diff-merges=first-parent` for PR-level diffs, plus a metadata-only pass over all commits to collect AI trailers. |
| Unit of change | One first-parent commit = one landed PR. That is a squash commit in Artemis, Graylog and Keycloak and a merge commit in Camunda. Committer date is the landing time. |
| Snapshots | 12 quarter starts (2024-01-01 … 2026-10-01) + 2025-03-01 + END = 14 per repo (Artemis already has these plus 2024-03-01). Each is the first-parent commit before 00:00 UTC on that date. Read via `ls-tree` + `cat-file`, so no working-tree checkout is needed. |
| Windows | Hotspots: 12 months (3-month emerging, full-history chronic). Coupling: 24 months. Bonus: PRE/POST/LATE around 2025-03-01, plus ±6 months around each repo's detected adoption date. Monthly series from 2024-01. |
| Cleaning | Flag rows, never delete them: bots, noise commits (>500 files or >50k changed lines), structural events, and generated/vendored/lockfile/i18n/docs/template/fixture paths. Map renamed paths to their END paths. Merge author identities via mailmap and email. |
| AI labelling | Attribution ∈ {ai_attributed (strong/weak), bot_automation, no_ai_signal, unknown}, plus era and an evidence string. The repo-level adoption date comes from agent-instruction files and the month trailers start appearing. No keyword-based or stylometric labels. |
| Hand-off | `manifest.json` plus a dozen CSV tables under `stage1/<repo>/<END_SHA>/<params_hash>/`. Snapshot file lists carry `blob_sha` so Stage 2 can reuse its parse cache. |
| Budget | About 6 person-hours and under 30 min of compute. The Stage 1 contract is frozen by hour 6. Zero LLM spend. |

### Graylog is a sure pick; Camunda keeps its slot only behind a tripwire

The three finalists differ most in size, workflow and how clean their AI-adoption story is. The human and bot split below was counted on the mainline of each clone for this report. AI shares come from the candidate screening. For the three candidates these use quarter-aligned windows (POST = 2025Q2–2026Q1, RECENT = 2026Q2–Q4) over non-merge commits ([candidates.csv](file:///home/claude/hackatum/data/candidates.csv)).

| | [Graylog](https://github.com/Graylog2/graylog2-server) | [Camunda](https://github.com/camunda/camunda) | [Keycloak](https://github.com/keycloak/keycloak) |
|---|---|---|---|
| Non-blank LOC at HEAD (Java / TS) | 967k (599k / 360k) | 2.76M (2.13M / 510k) | 1.22M (1.10M / 118k) |
| Frontend | React 18, one app | React 19, four apps | React 18, two apps |
| Commits reachable / first-parent | 30,372 / 17,804 | 124,513 / 27,209 | 32,948 / 20,812 |
| Mainline workflow | Squash (38 merges since 2025-03) | Merge queue (all 14,327 mainline commits since 2025-03 are merges) | Linear |
| Human landed changes/month, PRE → POST → LATE | 89 → 104 → 115 | 286 → 401 → 655 | 221 → 197 → 292 |
| Bot share of mainline, PRE / POST / LATE | 48% / 39% / 46% | 34% / 20% / 30% | 21% / 13% / 2% |
| AI-marked share, PRE → POST → RECENT | 0 → 3.4 → 20.5% | 0 → 3.0 → 28.0% | 0 → 0.3 → 7.6% |
| First agent-instruction file | CLAUDE.md 2026-02-19 (Claude trailers from 2026-01) | copilot-instructions 2025-07-23 | copilot-instructions 2026-07-14 |
| Licence / stars | SSPL-1.0 / 8.1k | Camunda License 1.0 + Apache parts / 4.3k | Apache-2.0 / 38.0k |

**Graylog** is the cleanest natural experiment. After removing its very large dependabot and github-actions share (2,226 + 409 mainline commits since 2024-03), human throughput is nearly flat. Its 37–39 active authors are constant across windows. The AI onset is abrupt and dated, and React gives a framework contrast to Artemis's Angular ([Graylog](https://github.com/Graylog2/graylog2-server/blob/master/CLAUDE.md)).

**Camunda** is the high-dose case. It has **5,966 Claude-trailer commits, 724 commits by copilot-swe-agent[bot], and an AI-marked share of 26–32% per quarter in 2026Q2–Q4** ([camunda/camunda](https://github.com/camunda/camunda/blob/main/AGENTS.md)). It is the only repo with enough AI-attributed changes for a statistically meaningful comparison of AI-attributed and no-signal changes within the post-era. Its roughly 170-module monorepo also stresses module detection in a way Artemis does not.

Camunda's costs are real. It is 2.9× Graylog's size. Its merge-queue history needs first-parent diffs and a rollup from second-parent commits to each PR. Its human activity more than doubled in the LATE window, which confounds any AI attribution, and it is source-available rather than open source.

**Keycloak** is cheaper, Apache-2.0 licensed and the best known of the three. But TypeScript is only about 10% of its code, and its adoption comes so late (2026-07) that an adoption-anchored after-window would hold under five months. That is below the six-month minimum used in the MSR 2026 studies ([He et al.](https://arxiv.org/html/2511.04427v3)).

**Final pick: Artemis + Graylog + Camunda.** The trade-off is to accept Camunda's efficiency risk in exchange for the strongest evidence for the tiebreaker bonus, and to contain that risk with two measures. Camunda is parsed prod-only: 58% of its Java is tests ([camunda](https://github.com/camunda/camunda)). And Keycloak's Stage 1 tables are produced anyway. The team should switch to Keycloak on any of three triggers. The first is a prod-only Stage 2 parse of Camunda's END snapshot that takes more than about 8 minutes or peaks above about 5 GB of the 7 GB RAM: fourteen snapshots at Artemis's measured 1.9× blob reuse cost about 7.4 parse-equivalents, so above that Camunda alone would eat more than an hour of Stage 2. The second is the organisers ruling out source-available licences, in which case Graylog's SSPL is affected too and Keycloak plus another Apache-2.0 repo would be needed. The third is failing to obtain a full Camunda clone before the venue network becomes the bottleneck.

## Full clones and rename detection are the two non-negotiables

Partial clones look attractive and are a trap for this workload. A blobless Artemis clone takes 6.7 s and 94.5 MB, against **41.8 s and 973 MB for a full clone** (27.7 s and 648 MB with `--single-branch`). But on the blobless clone, `git log -50 --numstat` took 21.75 s and lazily fetched 5,665 blobs into 50 new packfiles. That is 0.36–0.43 s per commit, which extrapolates to **77–93 minutes for the full develop history**, compared with 36 s on the full clone ([acquisition_timings.json](file:///home/claude/hackatum/data/artemis/acquisition_timings.json)). GitHub's own guidance agrees: for a developer on one reasonably sized repo, "the best approach is to do a full clone". In treeless clones, `git log -- <path>` and blame are "extremely slow and not recommended" ([GitHub Blog](https://github.blog/open-source/git/get-up-to-speed-with-partial-clone-and-shallow-clone/)).

This matters right away. The three candidate clones in `repos/candidates/` are **blobless** (`remote.origin.partialclonefilter=blob:none`), so they must be re-cloned in full before mining. A spring-boot proxy (64,347 commits) shows the rest of the pipeline is cheap: commit-graph 9.1 s, a numstat pass 48 s, and a stdlib parser writing 250,230 file rows in 46.3 s. Snapshot materialisation took 0.6 s with `git worktree` or 1.2 s with `git archive` ([git_mining_tooling notes; git-commit-graph docs](https://git-scm.com/docs/git-commit-graph)).

Windowing the log does not pay off either. A full-history `--numstat -M` pass took 34–36 s, while restricting it to commits since 2024-01-01 still took 29–34 s, because recent commits are larger. Mining everything once and filtering in pandas is faster to rerun and fully reproducible ([acquisition_timings.json](file:///home/claude/hackatum/data/artemis/acquisition_timings.json)).

Rename detection is on by default in porcelain `git log` ([git-scm diff-config](https://git-scm.com/docs/diff-config)), but the default rename limit is too low for Artemis. Git warned that exhaustive detection was skipped and asked for at least 2,942. Without rename detection, total churn is inflated by **41% (13.08M vs 9.29M lines)**. The 2024-09 server restructure (#9307) alone reads as 764,246 changed lines instead of 37,760 lines with 2,205 renames ([commits.csv](file:///home/claude/hackatum/data/artemis/mined_M_rl10000/commits.csv)).

Workflows differ across the four repos, so the unit of analysis must be explicit. **Artemis** has had a linear mainline since 2022: all 5,043 commits since 2024 are first-parent, and 93% of 2026 commits carry a squash "(#NNNN)" PR reference. **Graylog and Keycloak** are squash or linear. **Camunda** lands every PR as a merge commit, and a plain `git log --numstat` emits no diff rows for merges at all (on spring-boot, all 21,603 merges had zero rows). Camunda therefore needs first-parent diffs, which give one net diff per PR ([git-scm git-log](https://git-scm.com/docs/git-log)).

The cleaning rules below carry the same "flag, never delete" principle throughout, so every finding stays traceable and filters can be toggled downstream.

| Rule | Setting | Evidence |
|---|---|---|
| Refs | Mine END_SHA's first-parent ancestry only; never use `--all` for metrics | Artemis has 43,971 commits on all refs vs 12,808 on develop ([acquisition_timings.json](file:///home/claude/hackatum/data/artemis/acquisition_timings.json)) |
| Renames | `-M` (50%), `diff.renameLimit=10000`, plus a canonical path map to END | 53.3% of 2024-03→2025-03 code churn was recorded under paths that were later renamed ([rename_stats.json](file:///home/claude/hackatum/data/artemis/analysis/rename_stats.json)) |
| Noise / structural events | Flag commits over 500 files or 50k changed lines, plus a subject regex (restructure, upgrade, migrate, rename, format). Export an ignore-revs file | 47 Artemis commits, 28 of them since 2024-03, are mostly planned refactors and framework upgrades. No `.git-blame-ignore-revs` exists in Artemis (on any ref) or at HEAD in Graylog, Camunda or Keycloak ([noise_commits.csv](file:///home/claude/hackatum/data/artemis/analysis/noise_commits.csv)) |
| Coupling cap | Skip changesets over 30 files (and report the count at 50) | Code Maat default `--max-changeset-size 30` ([code-maat](https://github.com/adamtornhill/code-maat)) |
| Bots | Classify AI-agent bots first, then use the regex `\[bot\]\|dependabot\|renovate\|github-actions` on the author field | Graylog's mainline is 39–48% bot by window. Bots produced about 74% of hotspot edits in 91 large repos ([Muzammil et al., MSR 2026](https://arxiv.org/html/2602.13170v1)) |
| Path classes | Exclude lockfiles, i18n, generated code (openapi, `@generated` headers, the repo's own `linguist-generated`), docs, templates, fixtures and assets | Artemis excludes 248k lines at HEAD. The npm→pnpm commit changed 85.8k lines, of which only 768 were code ([loc_by_anchor.csv](file:///home/claude/hackatum/data/artemis/loc_by_anchor.csv)). Camunda declares 4 `linguist-generated` rules ([camunda .gitattributes](https://github.com/camunda/camunda/blob/main/.gitattributes)) |
| Identity | Apply `.mailmap` (`%aN/%aE`), then match lower-cased email, then collapse noreply logins | Artemis's top author uses 3 emails across 4,601 commits (36%). Of the four repos, only Graylog ships a `.mailmap` |
| Dates | Committer date for windows, author date kept for code age; reject implausible timestamps | Out-of-order author dates are common after rebases ([Flint et al.](https://arxiv.org/abs/2209.04511v1)) |
| Determinism | Pinned flags, `core.quotepath=off`, rows sorted by (first-parent index, sha, path); git version and params hash in the manifest | Two runs on the same END_SHA must produce byte-identical tables |

## Windows, not clone depth, answer "how much history?"

Once the full history is cached, each downstream use gets the window its evidence supports. Hotspots want recency and coupling wants volume. Drift wants regular calendar points, and the bonus wants symmetric windows with a visible pre-trend.

| Downstream use | Window or snapshots | Artemis first-parent commits | Evidence |
|---|---|---|---|
| Hotspot ranking (Stage 5) | Trailing 12 months to END; complexity measured at END | 2,189 | CodeScene suggests about 6 months for very active code up to "a couple of years" for an overview ([CodeScene](https://docs.enterprise.codescene.io/latest/configuration/projects.html)). Developers need a "bias towards the new" ([Lewis et al.](https://neverworkintheory.org/2013/06/06/does-bug-prediction-support-human-developers-findings-from-a-google-case-study.html)) |
| Emerging hotspots (bonus) | Last 3 months vs the prior 9 | n/a | CodeScene's sliding hotspot window |
| Chronic tag, ownership | Full history | 12,552 | Hotspots persist a median of 3.3 years ([Muzammil et al.](https://arxiv.org/html/2602.13170v1)) |
| Co-change coupling (Stages 3/5) | Trailing 24 months at file level. Longer history at module level via canonical paths | 3,620 | Quality plateaus around 15,000 commits and older history did not hurt ([Moonen et al.](https://cms.simula.no/sites/default/files/publications/files/10.1007_s10664-017-9588-z.pdf)) |
| Architecture drift (Stages 2–4) | Quarterly from 2024-01-01 to 2026-10-01, plus 2025-03-01 and END (14) | already resolved | Version labels do not track architectural change ([Le et al.](https://jgarcia.ics.uci.edu//wp-content/uploads/arcade_msr_2015.pdf)). Smells persist for 6–24 releases ([Sas et al.](https://link.springer.com/article/10.1007/s10664-022-10132-7)) |
| Bonus, sponsor cut | PRE [2024-03-01, 2025-03-01), POST [2025-03-01, 2026-03-01), LATE [2026-03-01, END]; monthly series from 2024-01 | 1,611 / 1,397 / 1,805 | Monthly panels from Jan 2024 with at least 6 months per side ([He et al.](https://arxiv.org/html/2511.04427v3); [Agarwal et al.](https://arxiv.org/html/2601.13597v2)) |
| Bonus, adoption-anchored | ±6 months around each repo's detected adoption month | Artemis 2025-12 | Both MSR 2026 studies date adoption per repo from repo artefacts |

Artemis's 24-month window holds only 3,620 commits. That is far below Moonen et al.'s plateau, so file-level coupling from 24 months will be sparse. Module-level coupling over a longer, rename-canonicalised history is the more robust primary view.

Quarterly calendar sampling matches the sponsor's Jan/Apr/Jul/Oct mockup and is defensible on persistence grounds. In Sas et al.'s data, God Components survive about 19 releases and component cycles about 6, with releases about 35 days apart. Quarterly points therefore see a typical smell several times, although the shortest-lived cycles will be missed ([Sas et al.](https://link.springer.com/article/10.1007/s10664-022-10132-7)). Monthly snapshots would roughly triple parse cost. Monthly granularity is still kept for the cheap metrics that need only git, where it costs nothing.

Two Artemis-specific facts shape how the snapshots must be read.

**Module boundaries move.** The server went from a layered `de/tum/in/www1` tree to 19 feature modules on 2024-09-12, and reached 33 modules by HEAD. The client restructured in March–April 2025 and again in May 2026. Stage 1 must therefore ship a per-snapshot path→module map as well as the rename map ([loc_by_anchor_modules_long.csv](file:///home/claude/hackatum/data/artemis/loc_by_anchor_modules_long.csv)).

**The sponsor's cut sits on top of planned restructurings.** "Introduce client module structure" (2025-03-18, 2,793 files, 1,793 renames), "Move entities to modules" (2025-03-27, 1,802 files) and "Co-locate client tests" (2025-04-07, 2,145 files) all land within five weeks after 2025-03-01 ([noise_commits.csv](file:///home/claude/hackatum/data/artemis/analysis/noise_commits.csv)). The 2025-04-01 snapshot (which contains the first two) and the 2025-07-01 snapshot (which contains the third) will show drift spikes that are maintainer-led refactoring. Stage 1's structural-events table exists precisely so Stage 7 can label it "planned restructuring" rather than "AI risk". Drift thresholds calibrated on pre-AI quarters must also account for the 2024-09 restructure inside that baseline.

Snapshots are cheap to deduplicate. Across the 15 resolved Artemis anchors there are **93,239 Java/TS file rows but only 49,440 unique blob IDs**, so a parse cache keyed by blob ID cuts Stage 2 work by **1.89×** (computed for this report from `git ls-tree` on [snapshot_anchors.csv](file:///home/claude/hackatum/data/artemis/snapshot_anchors.csv)). That is why `blob_sha` is a mandatory column in the hand-off.

## Artemis adopted coding agents nine months after the sponsor's cut

The March 2025 line is a reasonable tool-availability date. Devin's agent PRs start on 2024-12-24 and Claude Code's on 2025-02-24 in the AIDev dataset ([AIDev](https://arxiv.org/html/2507.15003v1)). Copilot's coding agent entered preview on 2025-05-19 and reached GA on 2025-09-25 ([GitHub Changelog](https://github.blog/changelog/2025-09-25-copilot-coding-agent-is-now-generally-available/)).

It is not when Artemis adopted agents. The evidence in git places the break between **December 2025 and February 2026**:

| Date | Artemis event |
|---|---|
| 2024-06-06 | `.coderabbit.yaml` added (AI review bot, not a coding agent) |
| 2025-03-24 | First CodeRabbit co-author trailer, from an accepted review suggestion |
| 2025-05-25 | Two Jules-attributed commits; no further AI trailers in 2025 |
| 2025-09-10 | CLAUDE.md first appears, on a feature branch only |
| **2025-12-12** | **AGENTS.md lands on develop: "Add AGENTS.md to steer GenAI based coding agents (#11811)"** |
| **2026-02-02** | **First Claude co-author trailer** (#11802) |
| 2026-02-11 | CLAUDE.md on develop (touched 46 times since) |
| 2026-09-05 | `skills/` (8 agent skills) and `.claude-plugin/` |
| 2026-11-01 | `llms.txt` |

Sources: [ai_signal_commits.csv](file:///home/claude/hackatum/data/artemis/analysis/ai_signal_commits.csv); [file_changes.csv](file:///home/claude/hackatum/data/artemis/mined_M_rl10000/file_changes.csv).

The activity data breaks at the same point. Through November 2025 the p90 commit size stayed between 761 and 1,810 lines. In December 2025 it reached **3,066**, and test lines added jumped to **45,651**, against 4,109–17,294 in the 2025 months before. Median commit size was 53–98 lines from March to October 2025 and 140–205 lines from November 2025 to February 2026 ([monthly_first_parent.csv](file:///home/claude/hackatum/data/artemis/analysis/monthly_first_parent.csv)).

The sponsor's windows hide this. PRE and POST look alike, with **134 vs 117 commits/month**, a median of **66 vs 94** lines per commit, and 0 vs 7 strict AI commits. The LATE window (2026-03 to now) is where everything changes: **202 commits/month, a 262-line median (4× PRE), a p90 of 3,386, median files changed doubling to 8**, a test:prod ratio of lines added of 0.99, and 90 strict AI commits ([window_compare.csv](file:///home/claude/hackatum/data/artemis/analysis/window_compare.csv)).

The other repos follow the same pattern. In the 12 months after the cut, explicit AI attribution is 0.5% of Artemis mainline commits (7 of 1,397), 3.4% for Graylog, 3.0% for Camunda and 0.3% for Keycloak. Only in 2026 does it climb to 20–32% per quarter for Graylog and Camunda ([candidates.csv](file:///home/claude/hackatum/data/candidates.csv)).

For the bonus, Stage 1 should therefore ship both framings. The sponsor's 2025-03-01 cut answers the question as posed. A per-repo detected adoption date tells the truer story, and the monthly series lets the judge see both vertical lines on one chart. The adoption rule must be deterministic. It takes the earlier of two dates: the first mainline commit adding a coding-agent instruction file (AGENTS.md, CLAUDE.md, `.claude/`, `.github/copilot-instructions.md`, `.cursor*`, GEMINI.md), and the first month with three or more strong-attributed mainline changes. Review-bot configs such as `.coderabbit.yaml` are excluded from the rule. Otherwise Artemis would date to 2024-06. The rule yields Artemis 2025-12, Graylog 2026-01, Camunda 2025-07 and Keycloak 2026-07. Stage 1 should record both component dates, because Camunda's instruction file (2025-07) predates its share jump (6% in 2026Q1 to 26% in 2026Q2) by almost a year. This mirrors how He et al. and Agarwal et al. dated adoption from repo artefacts and first agent-attributed PRs rather than from a global calendar date ([He et al.](https://arxiv.org/html/2511.04427v3); [Agarwal et al.](https://arxiv.org/html/2601.13597v2)).

Labels must be conservative, because explicit attribution is a lower bound with known holes. Claude Code writes `Co-Authored-By: <model> <noreply@anthropic.com>` and a "Generated with Claude Code" PR footer, but both can be switched off ([Classmethod](https://dev.classmethod.jp/en/articles/claude-code-attribution-setting/)). Squash commits drop the PR body, and a spot check of Artemis PR #14787 shows the footer exists only on GitHub ([PR 14787](https://github.com/ls1intum/Artemis/pull/14787)). Over 40% of projects with agent config files show no commit-level markers at all ([Robbes et al.](https://arxiv.org/html/2601.18345v1)). Off-the-shelf AI-code detectors score only 48–51% accuracy on source code ([Suh et al.](https://arxiv.org/html/2411.04299v1)). The scheme below therefore stores tiers with evidence and never infers authorship from style.

| Label | Rule | Example evidence |
|---|---|---|
| `ai_attributed`, strong | Agent bot author or committer (copilot-swe-agent[bot], devin-ai-integration[bot], google-labs-jules[bot], claude[bot]); a `noreply@anthropic.com` or `cursoragent@cursor.com` co-author; `Agent-Logs-Url` or `Claude-Session` trailers; aider suffix | 85 Claude trailers in Artemis. Copilot's `Agent-Logs-Url` exists only from 2026-03-20 ([GitHub Changelog](https://github.blog/changelog/2026-03-20-trace-any-copilot-coding-agent-commit-to-its-session-logs)) |
| `ai_attributed`, weak | A `Co-authored-by: Copilot` or CodeRabbit co-author, which also appears when a human accepts a review suggestion | 4 CodeRabbit trailers in Artemis |
| `bot_automation` | dependabot, renovate, github-actions, release bots; excluded from human-vs-AI comparisons | Camunda has 5,432 renovate[bot] mainline commits since 2024-03 |
| `no_ai_signal` | Everything else; never rendered as "human-written" | n/a |
| `unknown` | Missing data, for example when PR metadata was not fetched | n/a |
| Never used | Subject keywords and stylometry | Artemis ships AI *features* (Iris, Athena, Hyperion), so "AI/LLM/agent" keywords measure product work. All 5 "GPT/OpenAI" hits are features ([ai_signal_commits.csv](file:///home/claude/hackatum/data/artemis/analysis/ai_signal_commits.csv)) |

Two further cautions belong in the Explain stage. First, Hyperion is the largest new server module (52k prod + 58k test LOC at HEAD) and is an AI exercise-generation *feature*, so "AI-heavy module" must never be conflated with "AI-written module". Second, the sponsor's joke about agents that "delete failing tests" is not borne out by Artemis's aggregates. The test:prod ratio of added lines rose from 0.63 to 0.87 to 0.99 across windows. Commits that deleted test files and added no tests numbered only 3, 4 and 1 per window, none of them AI-tagged. All seven AI-trailer commits that deleted test files added more test lines than they removed ([test_deletions.csv](file:///home/claude/hackatum/data/artemis/analysis/test_deletions.csv)). The pattern is still documented in benchmarks ([ImpossibleBench](https://arxiv.org/abs/2510.20270v1)), so Stage 1 should emit per-commit skip and disable marker counts for test files: the detector then exists, and its quiet result becomes a finding in its own right.

## Artemis grew 2.4× since the cut, and the first artefact checks pass

The size series is striking. Counted with `loc_snapshot.py`, Artemis went from **719,294 non-blank lines at 2025-03-01 (436k prod / 283k test) to 1,761,209 at HEAD (916k / 845k)**. Files in the tree went from 9,174 to 16,239. The curve is flat for most of 2025 and then accelerates, adding **431k lines in the last eight weeks alone** ([loc_by_anchor.csv](file:///home/claude/hackatum/data/artemis/loc_by_anchor.csv)):

| Anchor | 2024-01 | 2025-03 | 2025-10 | 2026-01 | 2026-04 | 2026-07 | 2026-10 | HEAD |
|---|---|---|---|---|---|---|---|---|
| prod + test non-blank LOC | 619k | 719k | 747k | 831k | 965k | 1,057k | 1,330k | 1,761k |

How it was measured matters. The script reads each anchor's tree with `git ls-tree -r -l -z` and its blobs through one `git cat-file --batch`. It counts **non-blank lines, comments included**. It excludes assets, lockfiles, i18n JSON, the generated openapi client and `openapi.yaml`, files with `@generated`-style headers, docs, exercise templates under `src/main/resources/templates/`, test fixture data and IDE folders ([loc_snapshot.py](file:///home/claude/hackatum/scripts/loc_snapshot.py)).

Seven checks were run for this report against the existing per-file tables and the clone, to see whether the jump is a counting artefact. None found one.

| Possible artefact | Check | Result |
|---|---|---|
| Script bug | Net numstat `.java`/`.ts` lines over the 3,202 first-parent commits after the cut vs the physical-line delta between the two trees | Both are exactly **1,096,050**, so every line arrived through mainline commits ([file_changes.csv](file:///home/claude/hackatum/data/artemis/mined_M_rl10000/file_changes.csv)) |
| Copied files | Duplicate blob IDs among Java/TS files | 5 groups among 5,387 files at the cut; 5 among 11,377 at HEAD |
| Shadow package tree | Java package roots | All under `de/tum/cit/aet`: 1,850 → 4,304 main files, 638 → 2,152 test files |
| Moved files | Client-test relocation | −140,479 lines in `src/test/javascript`, offset by co-located `*.spec.ts`; both count as test |
| A few giant files | Mean file size vs file count | Prod Java mean 99.5 → 101.6 lines/file; prod Java files 1,849 → 4,306, test Java 645 → 2,161 |
| Fixtures and templates | Counted lines in fixture/mock/template/benchmark-named paths | About 20.7k at HEAD |
| Mass moves | Largest additions in 2026-09 to 2026-11 | Feature PRs, e.g. "Add the Java Gradle exercise generation worker (#13829)", 2026-10-27, +45,787 lines (23.4k Hyperion tests, 18.9k Hyperion prod); #13830 +33,500; #13828 +33,116 ([loc_HEAD_files.csv](file:///home/claude/hackatum/data/artemis/loc/loc_HEAD_files.csv); [commits.csv](file:///home/claude/hackatum/data/artemis/mined_M_rl10000/commits.csv)) |

What remains unverified is whether the new lines are *code*. Non-blank counting includes Javadoc and comments, and nobody has yet checked whether some Hyperion code is schema-generated without a header, or whether test classes embed large inline data or prompt strings. Before the number becomes a headline, the team should run a pinned scc (or another comment-stripping count) at 2025-03-01 and HEAD, spot-read the 20 largest new files, and phrase the claim as "non-blank lines grew 2.4×".

The data also does not support blaming the growth on AI. The 97 strict-AI commits after the cut are 3% of mainline commits but carry **14.4% (157,526) of the net Java/TS line growth**. They are disproportionately large, with a median of 443 vs 171 lines for no-signal commits. Still, 86% of growth landed in commits with no explicit signal, which may or may not have been AI-assisted ([ai_vs_nonai_after_split.csv](file:///home/claude/hackatum/data/artemis/analysis/ai_vs_nonai_after_split.csv)). Parse cost also follows the curve: the HEAD snapshot is about 2.5× the size of the cut snapshot.

## The hand-off contract keys every row to repo, END_SHA and snapshot

Everything Stage 1 emits lives under one content-addressed directory, so a rerun with the same END_SHA, flags and rule files is a no-op, and any finding in Stage 7 can cite its exact commits and snapshot. The `params_hash` is the SHA-256 of the git flag list, the script versions and the classifier rule file, following the cache layout in the tooling research. pyarrow and duckdb are not available, so CSV (gzip for the large tables) and SQLite are the formats; pandas reads both.

```
stage1/<repo_id>/<END_SHA>/<params_hash>/
  manifest.json            commits.csv           file_changes.csv.gz    path_map.csv
  snapshots.csv            snapshot_files/<SNAPSHOT_SHA>.csv           module_map.csv
  structural_events.csv    ignore-revs.txt       ai_events.csv          test_signals.csv
  monthly_metrics.csv      prs.csv (optional, GitHub API)
```

| Table | Grain / key | Columns | Main consumer |
|---|---|---|---|
| `manifest.json` | repo_id, end_sha | url, licence, default_branch, end_sha, end_committer_date, clone_mode, git_version, flags, rules_hash, params_hash, workflow (squash/merge_queue), sponsor_cut, adoption {config_file, config_sha, config_date, trailer_onset_month, adoption_month}, window definitions, counts (commits, first_parent, bot, noise, ai_strong, ai_weak) | All stages; Stage 7 citations |
| `snapshots.csv` | repo_id, end_sha, snapshot_sha | anchor_date, role (quarterly/sponsor_cut/end/window_start), committer_date, first_parent_index, prev_release_tag, next_release_tag, n_files, loc_prod, loc_test, loc_excluded | Stage 2 work list; Stage 4 timeline |
| `snapshot_files/<sha>.csv` | snapshot_sha, path | **blob_sha**, bytes, lines, nonblank, lang, kind (prod/test/excluded), reason, area, module, parse (bool) | Stage 2 parse list and blob-keyed cache |
| `module_map.csv` | snapshot_sha, path_prefix | area (server/client/other), module | Stages 3–4 drift |
| `commits.csv` | repo_id, sha | parents, n_parents, is_first_parent, fp_index, pr_number, author_key, author_name, author_email, author_date, committer_date, month, quarter, window_sponsor, window_adoption, files_changed, lines_added/deleted, code_lines_added/deleted, prod_added/deleted, test_added/deleted, test_files_added/deleted, n_renamed, is_bot, is_noise, noise_reason, structural_label, attribution, ai_strength, ai_tool, ai_evidence, n_member_commits (merge-queue repos) | Stages 3–7 |
| `file_changes.csv.gz` | repo_id, sha, path | status (A/M/D/R), similarity, old_path, canonical_path, added, deleted, is_binary, file_class, lang, module_at_end, is_ai_config, is_dependency_manifest | Hotspots, coupling |
| `path_map.csv` | repo_id, end_sha, historical_path | canonical_path (or `<deleted>`), n_renames, last_seen_sha | Cross-snapshot identity |
| `structural_events.csv` + `ignore-revs.txt` | sha | date, files, lines, renames, subject, pr_number, label (planned_restructuring/framework_upgrade/tooling_switch/formatting) | Stage 5 filters; Stage 7 "drift is not automatically bad"; blame |
| `ai_events.csv` | repo_id, sha, path_or_signal | event (config_added/config_modified/trailer/agent_author), tool, strength, date | Bonus timeline |
| `test_signals.csv` | sha, path | status, skip_added, skip_removed, focus_added (`.only`, `fit`), test_lines_added/deleted, replaced_in_commit | "Change quality" panel |
| `monthly_metrics.csv` | repo_id, month | commits_human, commits_bot, distinct_authors, median/p90 lines, prod_added, test_added, test_files_deleted, ai_strong, ai_share, noise_commits, pr_ref_share | Stage 4 time series |
| `prs.csv` (optional) | repo_id, pr_number | merge_commit_sha, user_login, user_type, head_ref, body_ai_signature, merged_by, reviews_human, reviews_bot, checks_conclusion | "Change quality" panel |

Stage 2 never needs a working-tree checkout. It reads blob contents by `blob_sha` through `git cat-file --batch` from the bare clone, parses each unique blob once, and materialises a directory with `git worktree add --detach` or `git archive` only for tools that insist on one. `git archive` honours `export-ignore`, so check `.gitattributes` first ([git-archive](https://git-scm.com/docs/git-archive)).

The sponsor's "Change quality" panel has git-only proxies: test:prod ratios, test deletions without replacement, skip markers, and the PR-reference share, which separates merged-through-PR changes from direct pushes. Artemis's PR-reference share was 0.78 / 0.72 / 0.96 by window, and 513 of 537 mainline commits without a PR reference since 2025-01 came from one maintainer. Show that only in aggregate, never by person ([window_compare.csv](file:///home/claude/hackatum/data/artemis/analysis/window_compare.csv)). Build status, test runs and review data exist only in the GitHub API, which is why `prs.csv` is optional.

A cheap Robustness demonstration closes the stage: run Stage 1 twice and show identical SHA-256 hashes for every table.

## Six person-hours cover Stage 1 when the team starts from existing scripts

Most of Stage 1 already exists as stdlib-plus-pandas scripts that run only `git` and are invoked with `python3 -I`. The Artemis outputs for END `d8fc4519563d` are already on disk.

| Asset | Path | What it gives | Measured cost on Artemis | Gap to close |
|---|---|---|---|---|
| `mine_history.py` | `/home/claude/hackatum/scripts/` | commits.csv, file_changes.csv, messages.jsonl and mine_meta.json from `-z --raw --numstat -M`; supports `--rev`, `--since`, `--rename-limit`, `--diff-merges-first-parent` | 36 s | Add trailer parsing, bot/AI/noise flags, fp_index, member-commit rollup for Camunda |
| `analyze_history.py` | same | Monthly table, AI signals, noise, window comparison, test deletions | 3 s | Adoption-date rule; weak/strong tiers |
| `hotspots.py` | same | Rename canonicalisation to HEAD paths, window hotspots | 16 s | Emit path_map.csv |
| `loc_snapshot.py`, `loc_rollup.py` | same | Per-revision LOC via ls-tree + cat-file, with classifier and module roll-up | 2–4 s/revision | Module regexes and openapi/template rules are Artemis-specific; add `blob_sha` |
| `snapshot_anchors.py` | same | Date → first-parent SHA plus release tags | 4.5 s | Use `T00:00:00Z` explicitly |
| `candidates/*.py` | `/home/claude/hackatum/scripts/candidates/` | Screening: LOC, history, AI share, growth, ranking CSV (blobless-safe) | n/a | Reference only |
| Artemis data | `/home/claude/hackatum/data/artemis/` | Mined tables (with and without renames), analysis tables, LOC for 15 anchors, anchors CSV, timings | n/a | Regenerate after rule changes |
| Candidate data | `/home/claude/hackatum/data/candidates.csv`, `data/candidates/` | 31-row comparison, per-repo JSON | n/a | n/a |
| Clones | `/home/claude/hackatum/repos/Artemis` (full, all branches, 1.2 GB); `repos/candidates/{graylog2-server,camunda,keycloak}` (**blobless**) | n/a | n/a | Re-clone the candidates in full |

The schedule below assumes one person owns Stage 1 and a second joins at the end to agree the contract. Compute times for Artemis are measured. For the others they are extrapolations, and Camunda's full-clone size and mining time are unmeasured.

| Hours from kickoff | Work | Output |
|---|---|---|
| 0:00–0:45 | Full single-branch clones of Graylog, Camunda and Keycloak (Artemis cached); commit-graph; pin END_SHAs; manifest skeleton | 4 bare clones, manifest |
| 0:45–2:00 | Generalise `mine_history.py` (trailers, flags, merge-queue rollup); run on all four | commits, file_changes |
| 2:00–3:30 | Per-repo classifier and module rules; resolve 14 anchors; LOC and file lists per snapshot | snapshots, snapshot_files, module_map |
| 3:30–4:30 | Bots, noise, structural events, rename map, AI tiers, adoption dates | path_map, structural_events, ai_events |
| 4:30–5:30 | Monthly metrics, test signals; double run with hash comparison; freeze contract with the Stage 2 owner | monthly_metrics, test_signals, hashes |
| 5:30–6:00 | Camunda tripwire: prod-only Stage 2 parse of END; decide Camunda or Keycloak | Decision recorded in manifest |
| optional 6:00–8:00 | GitHub API enrichment if a team token works | prs.csv |

If time runs short, drop items in this order. The first items cost the story least.

| Order | Drop | What survives |
|---|---|---|
| 1 | GitHub API enrichment (`prs.csv`) | Change-quality panel uses git proxies |
| 2 | Keycloak hedge | Clone it only if the tripwire fires |
| 3 | Patch-level skip/disable marker scan | Status-D test deletions and test:prod ratios |
| 4 | 2024-03-01 extra anchor and any 2023 baseline | 5 pre-cut quarters from 2024-01 |
| 5 | Quarterly parsed snapshots for Camunda | Semi-annual (2024-03, 2024-09, 2025-03, 2025-09, 2026-03, END); git-only metrics stay monthly |
| 6 | Camunda entirely | Keycloak as the third repo |

Never drop the pinned END_SHA, full clones with `-M`, the bot/noise/structural flags, the rename map, the manifest, or the pair of sponsor cut and detected adoption date. The last of these costs minutes and carries the bonus narrative.

## Risks and open decisions to settle before hour one

| Risk or decision | Why it matters | Recommendation |
|---|---|---|
| Camunda's size (2.76M LOC, 124,513 commits) | Efficiency is judged; the parse time of the team's actual parser is unknown | Tripwire at hour 6; prod-only parse; blob cache |
| Licences (Graylog SSPL, Camunda License 1.0) | The brief says only "2+ years, 300k+ LOC"; organisers may mean open source | Ask organisers at kickoff; Keycloak is Apache-2.0 |
| Venue bandwidth | The Artemis full clone took 42 s on a datacentre link; Camunda's full pack size is unmeasured | Pre-clone and carry on USB; never re-clone during the event |
| Pinning date | Artemis develop moves about 10 commits/day | Pin once at kickoff, or keep the 2026-11-27 pins for comparability with this research |
| LOC headline | 719k → 1.76M is real in the tree, but comment share is unchecked | Comment-stripped recount and top-20 file read before any slide claims it |
| AI attribution coverage | Trailers are a floor; squash drops PR bodies; Copilot co-author is ambiguous | Tiers + "AI-attributed" wording + coverage caveat; aggregate by module and month, never by developer |
| GitHub API access | REST and GraphQL were blocked in the research sandbox | Test a team token in hour 0; treat `prs.csv` as optional |
| Pre-written code | Hackathon rules on bringing scripts are not covered by these notes | Check hackaTUM rules; if disallowed, treat the scripts and timings as reference designs |
| Drift calibration baseline | Pre-AI quarters contain the 2024-09 server restructure; the cut is followed by the 2025-03/04 client restructure | Calibrate thresholds on densities, with structural events labelled |

## Conclusion

The question "how much history?" has a short answer here: all of it, once, because the full Artemis history costs less than a minute to mine and every shortcut corrupts something downstream. Partial clones break numstat, shallow clones break churn, and skipping rename detection adds 41% phantom churn. The real Stage 1 deliverable is therefore a set of pinned, rename-canonicalised, flagged facts, not a download. Stage 6's LLM can only "sit on top of facts" if Stage 1 has already labelled which large changes were planned restructurings, which commits were bots, and which carried explicit AI evidence at which strength.

The most valuable insight for the tiebreaker is that the sponsor's March 2025 line is when the tools became available, not when these teams adopted them. In all four repos, explicit AI use stays at or below 3.4% for a year after the cut. In Artemis it then arrives over three months (December 2025 to February 2026), together with AGENTS.md, CLAUDE.md, Claude trailers and quadrupled commit sizes. A team that shows the sponsor's cut, the detected adoption line and the monthly series side by side can answer "Better or worse after AI?" more honestly than a two-snapshot comparison. Graylog, with flat human activity, serves as the clean case, and Camunda as the high-dose case.
