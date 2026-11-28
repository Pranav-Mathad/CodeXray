# Judge boundaries and hotspots, annotate only facts

**Recommendation.** Build Track C architecture-first, with exactly two judge dimensions. The first is **Boundaries and coupling**. It is anchored in Artemis's own ArchUnit API rule, in single-import cycle breakers and in base modules that import feature modules. The second is **Change-risk hotspots**, ranked by revisions × complexity with method line ranges as evidence. The LLM writes one checkable sentence and one fix for each of the top findings and never detects, counts or ranks. A one-hour spike on Artemis gives this design an unusual amount of support: every fact needed for the sponsor's "4 facts + 1 judgement" pattern came out of regex parsing in about 15 s per snapshot, and the hotspot top-10 overlapped at **Jaccard 0.82–1.0 across 9/12/15-month windows**. The literature points the same way. Anti-patterns that combine structure with change history carry **117% to 11,968% more bugs** ([Mo et al., TSE](https://www.cs.drexel.edu/~yc349/papers/2019/tse2019.pdf)), and process metrics beat product metrics (AUC 95% vs 54%) ([Majumder et al.](https://arxiv.org/abs/2008.09569)). The LLM layer costs about **$19 per fresh 3-repo run**, so it fits easily inside 150 EUR/day. Robustness comes from the design: deterministic ranking, a content-hash cache and k=3 voting. It does not come from temperature, which Opus 5.5 rejects. For the AI bonus, two ingredients stop the most likely embarrassing mislabels: per-KLOC normalisation, and a fixed-partition comparison that separates planned restructurings from erosion. Artemis's two large architecture jumps (2024-09 and the newly found **2026-05-25 core split**) are maintainer restructurings. Its rule violations per KLOC did not rise in the agent era. Every number below is a regex-spike approximation on Artemis only until Track A's Stage 3 graph reproduces it.

## The recommended design fits in five tables

The design follows the sponsor's own example. Coupling and cycle facts lead to "every change ripples", which is Dimension 1. "Mixes orchestration and persistence (lines 120–188)" is Dimension 2. A third, separate panel answers the bonus question. "Better or worse after AI" is a drift panel, not a third judge dimension.

**Dimension 1, Boundaries and coupling** (finding types, gates and evidence):

| Finding type | Gate (deterministic) | Priority P (percentile ranks pr within type and repo) | Evidence lines | Why this one |
|---|---|---|---|---|
| `rule_violation` (repo's own rule) | Import from module A into module B outside `B.{api,domain,dto}` and not on B's ignore list. Grouped per (A → B, target layer) | pr(#imports) × pr(commits_12m of violating files) × w, where w = 1.0 if the target is a repository, 0.8 for service/web, 0.6 otherwise | Each import line (+ the rule's file:line) | Maintainer-written rule, so zero "opinion"; 74/74 spike hits into guarded modules were explained |
| `cycle_break` | Bidirectional module pair where the weak direction has ≤3 import statements and strong/weak ≥10 | pr(Ca files of the weak edge's source module) × pr(strong-direction statements) | The 1–3 offending import lines plus the imported declaration | A one-line fix with a large blast radius; ranks the edges that are cheap to cut instead of reporting "everything is one SCC" |
| `upward_dependency` | A base module (I ≤ 0.10 and imported by ≥50% of modules: server `core`, client `foundation`) imports a feature module. Grouped per base sub-package | pr(#imports) × pr(Ca of base) × (0.5 if sub-package is `config`/wiring) | Import lines per sub-package | Inverted dependency; matches the sponsor's "layer boundaries blurred" |
| Context only (no findings) | Ca, Ce, I = Ce/(Ca+Ce), module SCC size, propagation cost, modularity Q of the declared partition, class fan-in > 56 (Alves 90th percentile) as a "hub" badge | n/a | n/a | Useful in the overview map, weak as fix-it items |

**Dimension 2, Change-risk hotspots:**

| Finding type | Gate | Priority | Evidence lines | Why |
|---|---|---|---|---|
| `hotspot` | Production, non-generated file, ≥5 non-bot, non-noise commits in 12 months | Raw score = revisions_12m × decision points (lizard CCN sum, or branch tokens as fallback), ranked **separately for server and client**. P = within-side percentile | Top 2 methods by complexity, flagged if CCN > 14 or length > 74 LOC (Alves 90th percentile) or cognitive complexity > 15 (PMD/Sonar default) | The most robust ranking measured, and the CodeScene logic judges already know |
| `contract_coupling` (optional) | 24 months, changesets ≤30 files, ≥5 shared commits, degree ≥0.30, crosses client↔server or modules, no static edge. Trivial `x.component.ts`↔`x.component.html` pairs dropped | pr(degree) × pr(shared commits) | Both files, plus the commit SHAs | Modularity violation was the most common and most costly debt type ([Xiao et al.](https://blog.acolyer.org/2016/06/13/identifying-and-quantifying-architectural-debt/)) |
| Badges on every hotspot | Survives the 9/12/15-month windows; authors_12m; module test:prod LOC ratio; AI-trailer share vs repo baseline | n/a | n/a | Robustness and bonus context |

**Ranking (Stage 5 output, consumed by Stage 7):**

| Step | Rule |
|---|---|
| One root, one finding | Child warnings (individual imports, individual smells) are only evidence inside their parent finding. They never become top-level items |
| Cross-type merge | final = w_type × P, with w = 1.0 for rule_violation, cycle_break and hotspot, 0.9 for upward_dependency and 0.7 for contract_coupling. At most 3 findings per type in the top 10 |
| Tiers | Critical ≥0.9, High ≥0.7, Medium ≥0.4, otherwise Low |
| Order | Tier desc → final rounded to 2 dp desc → stable finding id asc |
| LLM influence | None on selection. An `insufficient_evidence` verdict or a validator failure can demote a finding by at most 3 places |
| Robustness proof printed in the report | Top-10 Jaccard across 9/12/15-month windows and END vs END−1 month; byte-identical reruns (cache); verdict agreement across 2 fresh runs, target α ≥ 0.8 |

**LLM judge calls (Stage 6):**

| Call | Scope | Tier | Input | Output |
|---|---|---|---|---|
| C2 `judge_finding` | Top ~60 findings per repo at END | Sonnet-class, effort `medium` | Cached rubric prefix + ≤5k-token packet: facts JSON, neighbourhood, history, 2–4 line-numbered code slices | Schema-constrained JSON: verdict, claim (≤2 sentences), citations, fix |
| C3 `judge_top` | Top 15 per repo | Opus-class, effort `medium`, k=3 | Same packet | Majority verdict; claim and fix taken from the cleanest-validating majority sample |
| C4 `judge_drift` | Top 5 items per snapshot transition | Sonnet-class | Facts delta + structural-event subjects + ≤2 slices | intentional_growth / erosion / planned_restructuring / insufficient_evidence |
| C1 `module_summary` | Each module at END (re-run only when its evidence hash changes) | Haiku-class, effort `low` | Public API skeleton, fan-in/out modules, top-5 churn files (≤6k tokens) | 2 sentences + 3 cited responsibilities, for newcomers |
| V `validate` | After every call | Deterministic | Packet + output | pass / retry once / template fallback |

**Bonus analysis (drift panel):**

| Element | Computation |
|---|---|
| Per-transition card | Growth share = added classes / new total. Restructure share = (moved + removed) / old total. Both are divided by months in the transition. Erosion flags E1–E4 (below). Label: Stable / Growing / Noticeable / High, plus a "Planned restructuring" badge from Stage 1 structural events |
| Fixed-partition decomposition | Re-evaluate the newer snapshot under the older snapshot's module map, so re-partitioning (planned) is separated from new code |
| Charts | (1) drift timeline with labels; (2) rule divergences, mutual module pairs and (optionally) cognitive complexity per KLOC over 14 snapshots, own vs projected partition; (3) monthly change-process series with two vertical lines (sponsor cut 2025-03 and detected adoption) and AI-attributed vs no-signal commits stratified by size |
| LLM | C4 classifies intent only for flagged transitions. All numbers are deterministic |

## Three ways to build Track C, and why architecture-first wins

All three approaches below are viable in 20 hours. They differ in what they make the report open with, and that is what Actionability judges first.

| | **A. Architecture-first, rule-backed** (recommended) | **B. Hotspot / code-health-first** (CodeScene-style) | **C. Broad tool aggregation** (Sonar-style /100) |
|---|---|---|---|
| Core idea | Repo's own rules + cheap cycle breakers + upward deps (D1), and churn × complexity hotspots (D2). LLM annotates the top findings | Per-function health score 1–10 from lizard/PMD smells; hotspot = churn × (10 − health); change coupling and ownership; architecture only as context | PMD + jscpd + lizard + OSV + Gitleaks (+ Semgrep) normalised into Code quality / Security / Maintainability / Reliability, matching the mockup |
| Actionability | **High**: opens with "violates your own rule" and "1 import closes a cycle with 216" | High: red hotspots first | **Low**: rule dumps; SonarQube output has many false positives vs experts ([Ghost Echoes](https://arxiv.org/abs/2408.10754)) |
| Traceability | **High**: every finding is an edge or line in the graph Track B draws | Medium: file/method lines, weak link to the graph view | Medium: lines exist, but no graph anchor |
| Understandability | **High**: module map + client↔server REST edges | Medium: treemap, few module relations | Low: scores without structure |
| Robustness | High: structural facts are deterministic for a pinned SHA; hotspot top-10 Jaccard 0.82–1.0 | High: health is per-blob deterministic | Medium: tool versions and rulesets drift; many near-ties |
| Efficiency (AI use) | **High**: the LLM only judges intent and responsibilities | High | Medium: the LLM tends to be used to summarise warning piles |
| Bonus fit | Strong: per-KLOC conformance, fixed-partition drift | **Strongest literature link**: cognitive complexity per KLOC is the largest measured post-adoption effect (+35–43%) ([Agarwal et al.](https://arxiv.org/html/2601.13597v2)) | Weak: warning counts are size-confounded |
| Differentiation vs prior art | Sonar's architecture analysis is **not in Community Build** ([Sonar](https://community.sonarsource.com/t/architecture-analysis-in-sonarqube-server-2026-4/186120)), so free intended-architecture checks are rare | Looks like a CodeScene clone | Looks like a SonarQube clone, and SonarQube Java needs compiled classes ([Sonar docs](https://docs.sonarsource.com/sonarqube-server/analyzing-source-code/languages/java)) |
| Hours to a demoable MVP | **≈8** (spike scripts exist) | ≈9 (health model for 2 languages) | ≈12+ (5 tools × 3 repos × normalisation) |
| Main risk | Rules must be re-derived per repo (Graylog unknown; Camunda via Maven deps) | Thresholds for TS are borrowed from Java benchmarks | Noise drowns the top 10; sponsor's "500 warnings" anti-pattern |

**Pick A, take one ingredient from B and leave C as a garnish.** From B, take the hotspot list as Dimension 2, plus cognitive complexity per KLOC in the drift chart if PMD/lizard timing allows. From C, take only an optional Security letter: OSV-Scanner on lockfiles plus Gitleaks on HEAD, with Sonar's "worst issue decides the letter" rule, about 1.5–2 h. It sits first on the drop list. C's breadth directly contradicts "two judge dimensions with real evidence beat nine", and B leaves the graph that Track B is building without a story.

## Artemis already produces sponsor-grade findings

### The strongest spike results, and how far to trust them

All numbers come from regex parsing of the pinned clone (HEAD `d8fc4519563d`, 2026-11-27) with stdlib, pandas and networkx. Line numbers marked as verified were checked in the working tree. "Regex" means the count must be confirmed on Track A's Stage 3 graph before it goes on a slide.

| # | Finding | Key numbers | Status | Source |
|---|---|---|---|---|
| 1 | **The repo encodes its own module rule.** `AbstractModuleAccessArchitectureTest` lets other modules touch a module only via `api`, `domain` and `dto`, plus an ignore list (L31). A second test forbids repositories on that list, because direct access to an optional module's repository "breaks application startup when that module is disabled" (Javadoc L64–66) | Guarded modules: **2 at 2025-03-01 → 12 at HEAD**. All **74/74** spike hits into guarded modules are ignore-list classes, so the regex agrees with ArchUnit. The 21 unguarded modules receive 6,316 non-API imports, including **1,279 cross-module repository imports from 683 files** (account 261; `UserRepository` alone has 255 importers) | Rule text verified; counts regex. The startup consequence applies only to *optional* (conditionally enabled) modules, so check which modules are `@Conditional` before claiming it for account/core | [AbstractModuleAccessArchitectureTest.java](file:///home/claude/hackatum/repos/Artemis/src/test/java/de/tum/cit/aet/artemis/shared/architecture/module/AbstractModuleAccessArchitectureTest.java); [java_summary.json](file:///home/claude/hackatum/data/track_c_spike/HEAD/java_summary.json) |
| 2 | **Cheap cycle breakers.** 33 of 34 server modules (and 33 of 35 client modules) form one SCC. That fact is useless as a headline, but the lopsided pairs are actionable | Server: core→text 1 import (`AgentToolArguments.java:18`) vs 122; programming→jenkins 1 (`ProgrammingExerciseExportService.java:4`) vs 59; account→exam 1 (`User.java:55`) vs 40. **71 of 152** bidirectional pairs have a weak side ≤3. Client: **foundation→admin 1 import** (`base-api-http.service.ts:1`, enum `HttpMethod`) **vs 216** | Lines verified; counts regex | [java_bidirectional_module_pairs.csv](file:///home/claude/hackatum/data/track_c_spike/HEAD/java_bidirectional_module_pairs.csv); [ts_bidirectional_module_pairs.csv](file:///home/claude/hackatum/data/track_c_spike/HEAD/ts_bidirectional_module_pairs.csv) |
| 3 | **Base modules import features.** Server `core` (I 0.039, 1,594 dependent classes) imports **25 feature modules in 249 statements**; 14 of them come from `core/service/agent`, added 2026-11-01 (#14417, MCP agent access). Client `foundation` (1,286 importing files, I 0.015) imports 12 modules in 35 statements | Wiring code (`config` 71 statements, `web` 47) is partly legitimate. The LLM's `legitimate_wiring` verdict exists for exactly this case | Regex; commit and lines verified | [java_module_edges.csv](file:///home/claude/hackatum/data/track_c_spike/HEAD/java_module_edges.csv); [finding_examples.json](file:///home/claude/hackatum/data/track_c_spike/finding_examples.json) |
| 4 | **ExamService is the server hotspot** | 31 revisions, 8 authors (12 months), 1,696 non-blank lines, ≈234 decision points, 70 methods, fan-out 94. **#1 among server files in the 9-, 12- and 15-month windows.** Evidence: `getStatsForChecklist` L1405–1528 | Decision points are a branch-token proxy, not McCabe; method span verified | [hotspots_server_12m.csv](file:///home/claude/hackatum/data/track_c_spike/HEAD/hotspots_server_12m.csv) |
| 5 | **Hotspot ranking is stable; churn is not** | Raw score top-10 Jaccard **1.0 / 0.818 / 0.818** (9v12 / 9v15 / 12v15), 9 of 10 survive all windows. Churn-only 0.43–0.82; within-language percentile 0.54–0.82 | Measured; complexity is a HEAD snapshot, which helps stability | [history_summary.json](file:///home/claude/hackatum/data/track_c_spike/HEAD/history_summary.json) |
| 6 | **Client→server REST linkage works by regex** | 1,271 endpoints in 240 controllers; **703 of 756 Angular call sites (93%) match an endpoint**, 98.6% of the 713 whose URL could be reconstructed; 1.4 s. The 10 "no-endpoint" calls are all false positives, so **do not ship "dead endpoint" or "broken call" findings** | Regex; ≈20 call sites hand-checked | [rest_summary.json](file:///home/claude/hackatum/data/track_c_spike/HEAD/rest_summary.json) |
| 7 | **Two planned restructurings dominate drift.** 2024-09 server split (#9307): a2a 0.782, 77.8% of classes moved. **2026-05-25 core split** ("Reorganize user and account code…" #12712, 255 renames; "Extract course and admin modules from core" #12784, 705 renames): 9 new modules, mutual pairs 75 → 141 | Under the old partition, divergence density rises only **+5%** (3.89 → 4.10/KLOC) instead of **+59%** (→ 6.19) | Regex; commits verified | [drift_by_anchor.csv](file:///home/claude/hackatum/scripts/track_c_drift/out/drift_by_anchor.csv); [projected_partition.csv](file:///home/claude/hackatum/scripts/track_c_drift/out/projected_partition.csv) |
| 8 | **Rule violations per KLOC fell in the AI era** | 5.32 (2024-10) → 5.11 (2025-03) → 4.27 (2026-01) → 3.89 (2026-04) → 6.19 (2026-07, split) → **4.82 at HEAD**, while prod KLOC grew 172 → 437. Cross-module edges into `api` packages grew 0 → 433 | Approximate rule (non-api/domain/dto target, core excluded, **no ignore lists**), server only: trust the trend, not the level | [violations_breakdown.csv](file:///home/claude/hackatum/scripts/track_c_drift/out/violations_breakdown.csv) |
| 9 | **Hotspots are not AI-driven, and agents do not delete tests** | Top-15 hotspot revisions carry 3.9% strict-AI trailers vs 4.6% of all 12-month commits. AI-strict commits are 3% of commits but 14.4% of growth. 14-day rework 0.353 vs 0.335 for no-signal commits (n = 76), which is no detectable difference. All 7 AI test-deleting commits added more test lines than they removed | Trailers are a lower bound | [ai_vs_nonai_after_split.csv](file:///home/claude/hackatum/data/artemis/analysis/ai_vs_nonai_after_split.csv); [rework14.py](file:///home/claude/hackatum/scripts/track_c_drift/rework14.py) (output not yet saved to CSV) |
| 10 | **A parser artefact to avoid** | 2024-04 → 2024-07 the code dropped all 362 wildcard imports. Expanding wildcards had faked a PC drop of 0.273 → 0.101 | Measured | [drift_by_anchor.csv](file:///home/claude/hackatum/scripts/track_c_drift/out/drift_by_anchor.csv) |

The spike also showed what **not** to ship as findings. Per-class "untested" flags fail because 403 of 1,249 service/web classes look untested, yet Spring integration tests exercise resources over HTTP. Generic layer violations are mostly noise: most of the 98 non-web→web hits are `*WebsocketTopics` constant classes or Javadoc-only imports. "Everything is one SCC" is always true here. "Dead endpoints" ignore non-Angular callers ([artemis_findings_spike notes](file:///home/claude/hackatum/research_notes/Stages%205%20and%206%20analysis%20and%20LLM%20judge/artemis_findings_spike.md)). Generic layer rules can return later, but only behind a per-repo allowlist.

### Why these metrics, in the literature's own numbers

The case for combining history with structure is the best-supported result in this field. Across 700 GitHub projects, **process-metric defect predictors reached median recall 98% and AUC 95%, against 44% and 54% for product metrics** ([Majumder, Mody, Menzies](https://arxiv.org/abs/2008.09569)). Object-oriented metrics lose their association with faults once class size is controlled ([El Emam et al., summary](https://neverworkintheory.org/2011/07/07/the-confounding-effect-of-class-size-on-the-validity-of-object-oriented-metrics.html)). That is why the CK suite and the Maintainability Index are not in the design. At architecture level, files in any of six history-plus-structure anti-patterns had 117–11,968% more bugs. **Unstable Interface and Crossing were the most harmful patterns and Package Cycle the least** ([Mo et al., TSE](https://www.cs.drexel.edu/~yc349/papers/2019/tse2019.pdf)). Cycles therefore rank by fix cost and blast radius, never by mere existence. A few roots explain most of the cost: **the top-5 architectural debts consumed 20–61% of maintenance effort** in seven Apache projects ([Xiao et al., ICSE 2016](https://blog.acolyer.org/2016/06/13/identifying-and-quantifying-architectural-debt/)). That justifies "one root, one finding" and a top-10 that opens the report.

Thresholds are borrowed rather than invented. Method McCabe 14, method length 74 LOC and module fan-in 56 are the **LOC-weighted 90th percentiles of a 100-system benchmark** ([Alves, Ypma, Visser](https://list.inf.unibe.ch/hyperkitty/list/moose-dev@list.inf.unibe.ch/message/5JKRBNHFQI3AFFUZJELPGASSYK4HWQPO/attachment/4/Alves101.pdf)). The cognitive-complexity limit of 15 is PMD's default ([PMD design rules](https://docs.pmd-code.org/latest/pmd_rules_java_design.html)), and cognitive complexity correlates with comprehension time ([Muñoz Barón et al.](https://arxiv.org/abs/2007.12520)). Applying these Java-derived thresholds to TypeScript is an assumption, and the report should say so. The hotspot logic mirrors CodeScene, which ranks "files with high change frequency and low Code Health" and tells users that red targets come first ([CodeScene](https://codescene.io/docs/guides/technical/hotspots.html)). Its vendor study reports **15× more defects in low-health code** ([Code Red](https://arxiv.org/abs/2203.04374v1)). Cite that as motivation only, never as a property of our score. Ranking uses commit counts rather than churned lines, with bots excluded, because **automated accounts made 74% of hotspot edits** across 91 repos ([Muzammil et al.](https://arxiv.org/abs/2602.13170v1)). Relative measures beat absolute ones (R² 0.81 vs 0.05) ([Nagappan & Ball](https://www.st.cs.uni-saarland.de/edu/recommendation-systems/papers/ICSE05Churn.pdf)), which is why drift is reported per KLOC. **No peer-reviewed study validates the specific multiplicative priority formulas.** Present them as heuristics motivated by this evidence, with the window-stability numbers as the empirical check.

## The LLM writes one checkable sentence per finding

### What the model is for, and what it is not

The detection evidence argues against letting the model find things. LLMs do well on structurally simple smells such as Large Class and Long Method, which metrics already catch, and hybrids produce more false positives on complex smells ([Souza et al.](https://arxiv.org/abs/2601.09873)). LLM refinement *on top of* dependency facts improved architecture recovery by +17.7% to +43.4% normalised accuracy ([Semref](https://arxiv.org/abs/2607.23774)). The output style also matters. Of 31,073 CodeRabbit reviews, **56.3% were rejected**, mostly as invalid, redundant or out of scope ([Lin et al.](https://arxiv.org/abs/2607.03316)). Concise comments with inline code suggestions are acted on most ([Cynthia et al.](https://arxiv.org/abs/2607.21997); [Sun et al.](https://arxiv.org/abs/2508.18771)). The LLM therefore answers one narrow question per dimension:

| Dimension | Question to the LLM | Verdict enum |
|---|---|---|
| Boundaries | "Given the facts and the offending lines, is this dependency a misplaced type, a missing API, or legitimate wiring? Propose the smallest fix." | `misplaced_type`, `missing_api`, `legitimate_wiring`, `insufficient_evidence` |
| Hotspots | "Name the 2–3 responsibilities this file mixes, each with a line range, and one extraction step." | `mixed_concerns`, `single_concern`, `insufficient_evidence` |
| Drift (bonus) | "Is this transition intentional growth, planned restructuring or erosion, given the delta and commit subjects?" | `intentional_growth`, `planned_restructuring`, `erosion`, `insufficient_evidence` |

### The packet: about 5k tokens, facts before code, every line numbered

Anthropic's guidance is to send "the smallest set of high-signal tokens" ([context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)). Two tools show how. Aider sends signature skeletons ([repo map](https://aider.chat/docs/repomap.html)), and PR-Agent prefixes each hunk line with its file line number and caps context at 10 lines ([PR-Agent analysis](https://deepwiki.com/qodo-ai/pr-agent/3.4-diff-processing-and-token-management)). Per-line citations made **86–88% of hallucinations automatically detectable with 0% false positives**, against 0% without citations ([Panda](https://arxiv.org/abs/2606.30689)). The deterministic slice rules follow from this. Every packet gets the class or file skeleton (signatures only). Add the top 2–3 methods by complexity, then each cross-module or cyclic import line with ±5 lines of context. Cap the code at about 250 lines. Never send a whole file over 300 lines, and send test files only for test findings. The worked example is the client cycle breaker, with the real lines from the clone:

```text
[SYSTEM, cached ~3k tok] You annotate ONE finding that deterministic analysis has already detected and ranked.
Facts are ground truth: never count, never re-rank, never invent line numbers.
Dimension=boundaries -> verdict in {misplaced_type, missing_api, legitimate_wiring, insufficient_evidence}.
Every number in `claim` must appear in <facts> or be a line number inside a cited slice.
claim <= 2 sentences; fix <= 2 sentences, one concrete refactoring step. If the slices do not show
the concern, answer insufficient_evidence. [+ 2 worked examples: one verified, one abstention]

[USER]
<finding id="artemis/cycle_break/C:foundation->C:admin" dimension="boundaries" rank="2" snapshot="d8fc451">
<facts>{"weak_edge_import_stmts":1,"reverse_edge_import_stmts":216,"foundation_importing_files":1286,
 "foundation_fan_in_modules":33,"foundation_instability":0.015,"foundation_outgoing_modules":12,
 "imported_symbol":"HttpMethod (enum)"}</facts>
<neighbourhood>admin->foundation 216 stmts; foundation->exercise 12; foundation->core 9; foundation->assessment 3</neighbourhood>
<history>foundation created 2026-05-29 by 18592374ae "Split shared client module into foundation, shared-ui, editor (#12814)"</history>
<code>
[E1] src/main/webapp/app/foundation/service/base-api-http.service.ts L1-7
   1| import { HttpMethod } from 'app/admin/metrics/metrics.model';
   2| import { inject } from '@angular/core';
   ...
   7| export abstract class BaseApiHttpService {
[E2] src/main/webapp/app/foundation/service/base-api-http.service.ts L40-42
  40|     private async request<T>(
  41|         method: HttpMethod,
  42|         url: string,
[E3] src/main/webapp/app/admin/metrics/metrics.model.ts L83-89
  83| export enum HttpMethod {
  84|     Post = 'POST',
  ...
  89| }
</code></finding>
```

### The output contract and the validator

Use native structured outputs (`output_config.format` with a JSON schema, all fields required, `additionalProperties: false`). Do not use the built-in citations feature or prefill: both conflict with structured outputs, and Opus 5.5 rejects prefill and `tool_choice` `any`/`tool` ([structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs); [Opus 5.5 migration guide](https://platform.claude.com/docs/models/opus-5-5/migration-guide)). Length limits go into the validator, not the schema.

```json
{
  "type": "object", "additionalProperties": false,
  "required": ["finding_id","dimension","verdict","confidence","claim","facts_used","responsibilities","citations","fix"],
  "properties": {
    "finding_id":  {"type": "string"},
    "dimension":   {"enum": ["boundaries","hotspots","drift"]},
    "verdict":     {"enum": ["misplaced_type","missing_api","legitimate_wiring","mixed_concerns","single_concern",
                             "intentional_growth","planned_restructuring","erosion","insufficient_evidence"]},
    "confidence":  {"enum": ["low","medium","high"]},
    "claim":       {"type": "string"},
    "facts_used":  {"type": "array", "items": {"type": "string"}},
    "responsibilities": {"type": "array", "items": {"type": "object", "additionalProperties": false,
        "required": ["name","evidence_id","start_line","end_line"],
        "properties": {"name": {"type":"string"}, "evidence_id": {"type":"string"},
                       "start_line": {"type":"integer"}, "end_line": {"type":"integer"}}}},
    "citations":   {"type": "array", "items": {"type": "object", "additionalProperties": false,
        "required": ["evidence_id","start_line","end_line"],
        "properties": {"evidence_id": {"type":"string"}, "start_line": {"type":"integer"}, "end_line": {"type":"integer"}}}},
    "fix":         {"type": "string"}
  }
}
```

| Check | Rule | On failure |
|---|---|---|
| V1 Shape | JSON parses; enums compared case-insensitively; `finding_id` equals the packet's id | Retry |
| V2 Dimension fit | The verdict belongs to the dimension's enum subset (table above) | Retry |
| V3 Citations in range | Each `evidence_id` exists, `slice.start ≤ start_line ≤ end_line ≤ slice.end`, and there is ≥1 citation unless the verdict is `insufficient_evidence` | Retry |
| V4 Numbers | Every number in `claim` and `fix` (after stripping thousands separators) equals a fact value or a line number inside a cited slice | Reject: "contradicts facts" |
| V5 Identifiers | Every backticked or CamelCase token appears in the cited slice text, a path or the facts | Retry |
| V6 Facts used | `facts_used` ⊆ packet fact keys and non-empty | Retry |
| V7 Responsibilities | `mixed_concerns` requires ≥2 non-overlapping in-range ranges; other verdicts allow 0 | Retry |
| V8 Style | claim ≤2 sentences and ≤60 words, fix ≤2 sentences; banned unsupported evaluatives ("badly designed", "poorly written", "clearly") | Retry |
| Retry policy | One retry with the failing check's message appended. A second failure stores `insufficient_evidence`, `validation_status: fallback`, and renders the deterministic template | Log rejection rate per check; print it in the report |

The sample answer for the packet above passes every check:

```json
{"finding_id": "artemis/cycle_break/C:foundation->C:admin", "dimension": "boundaries",
 "verdict": "misplaced_type", "confidence": "high",
 "claim": "`foundation` is imported by 1286 client files from 33 modules, yet line 1 of base-api-http.service.ts imports `HttpMethod` from the admin metrics model, closing a cycle against 216 admin-to-foundation imports. `HttpMethod` (lines 83-89) is a generic list of HTTP verbs with nothing admin-specific in it.",
 "facts_used": ["foundation_importing_files","foundation_fan_in_modules","weak_edge_import_stmts","reverse_edge_import_stmts","imported_symbol"],
 "responsibilities": [],
 "citations": [{"evidence_id":"E1","start_line":1,"end_line":1},{"evidence_id":"E3","start_line":83,"end_line":89}],
 "fix": "Move `HttpMethod` into foundation (for example foundation/service/http-method.ts) and let metrics.model.ts import it from there; this removes the only foundation-to-admin import."}
```

V4 accepts 1286, 33 and 216 as facts, and 1, 83 and 89 as cited lines. Had the model written "about 1,300 files", V4 would reject the claim. Stage 7 renders it the way the sponsor's slide does: four facts (foundation ← 1,286 files → instability 0.015 → 1 import into admin → cycle against 216 imports), then this judgement and a link to E1. A hotspot judgement has the same shape. For ExamService, the claim would cite revisions, authors and decision points from the facts, and `responsibilities` would carry line ranges inside `getStatsForChecklist` (L1405–1528) and its neighbours. That only works if the slices actually show distinct concerns; otherwise V7 forces `insufficient_evidence`.

### Determinism comes from the pipeline, not from temperature

Temperature 0 never guaranteed identical outputs. Qwen3-235B at temperature 0 produced **80 unique completions out of 1,000** because server batching is not batch-invariant ([Thinking Machines](https://thinkingmachines.ai/blog/defeating-nondeterminism-in-llm-inference/)). **Opus 5.5 rejects `temperature`, `top_p` and `top_k` with a 400** ([migration guide](https://platform.claude.com/docs/models/opus-5-5/migration-guide)). Sonnet 5.5 reportedly does too, per a third-party linter quoting the guide ([aiengineerguide](https://aiengineerguide.com/tools/model-migration-linter/errors/claude-sonnet-5-5-sampling-parameters/)), and Haiku 5.5 is unconfirmed. Omit sampling parameters for every model and set `effort` explicitly. On judges, majority vote over 3 runs beat single runs by 1.2–2.5 points of balanced accuracy, temperature 0 slightly hurt accuracy, and intra-rater α ranged only 0.27–0.79 against the 0.8 threshold ([Rating Roulette](https://arxiv.org/html/2510.27106)). Consistency is also not validity: production judges with test-retest above 0.95 still showed position bias above 0.10 ([Norman et al.](https://arxiv.org/abs/2606.19544)). Robustness is therefore built in four layers. Stage 5 ranking is deterministic. An application cache keyed by `sha256(prompt_version | model_id | effort | canonical packet)` returns byte-identical judgements on reruns. The top 15 use k=3 majority. Every call judges one finding alone, never two side by side, to avoid position bias. Be open about the cache in the demo, and show the fresh-run agreement numbers next to it.

### Models, prices and the budget

The sponsor portal (hackatum.check24.de) has an "LLM Access" guide and a usage dashboard but **names no models publicly**. Someone with team credentials must check the list, rate limits, and whether batch and prompt caching pass through ([portal](https://hackatum.check24.de)). Keep the pipeline provider-agnostic: one schema, with the validator outside the model. The prices below were fetched on 2026-11-28 in USD per million input/output tokens.

| Role | Anthropic ([pricing](https://platform.claude.com/docs/en/about-claude/pricing)) | OpenAI ([pricing](https://developers.openai.com/api/docs/pricing)) | Google ([pricing](https://ai.google.dev/gemini-api/docs/pricing)) |
|---|---|---|---|
| Cheap: module summaries, retries | Haiku 5.5 $0.10 / $0.50 (prompts ≤100k) | gpt-6-luna ≈$0.10 / $0.50 (approx.) | gemini-2.5-flash-lite $0.10 / $0.40; 3.1-flash-lite $0.25 / $1.50 |
| Workhorse: all findings, drift | Sonnet 5.5 $2 / $10 | gpt-6.2-sol $2 / $10 | gemini-3.1-pro-preview $2 / $12 |
| Top 15, k=3 | Opus 5.5 $4 / $20 | gpt-6.2-astra $8 / $40 (top 10 only) | gemini-3.1-pro-preview |
| Avoid for bulk | Fable 5.2 $8 / $40 | gpt-6-astra $10 / $50 | >200k-token Pro prompts |

| Call | Volume (3 repos) | ≈ $/call | ≈ Total |
|---|---|---|---|
| C2 Sonnet, all findings | 180 | 0.028 (4k in + 3k cached + 2k out incl. thinking) | $5.1 |
| C3 Opus, top 15 × k=3 | 135 | 0.056 | $7.6 |
| C1 Haiku, module summaries | ≈250 | 0.0012 | $0.3 |
| C4 Sonnet, drift items | ≈200 | 0.028 | $5.6 |
| **Full fresh run** | | | **≈$19** (≈$10–13 via Batch API; $0 when cached) |

Two fresh robustness runs plus about four development iterations come to about $120, or roughly 100–110 EUR at an unverified 1.10–1.20 exchange rate. That stays inside 150 EUR/day. The 5.x tokenizer produces about 1.0–1.35× more tokens than earlier models, which is already folded into these round numbers ([migration guide](https://platform.claude.com/docs/models/opus-5-5/migration-guide)). The minimum cacheable prefix is 512 tokens on all three 5.5 models ([prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)).

**Deterministic fallback.** The fallback is used when the model is unavailable, over budget or fails validation, and it is labelled "deterministic summary" in the UI. For boundaries: "`{src}` has {n} import(s) into `{dst}` ({file}:{line}), while `{dst}` imports `{src}` {m} times; `{src}` is used by {ca} files, so the cycle couples them. Moving `{symbol}` removes the edge." For hotspots: "`{file}` changed in {rev} commits by {authors} authors in 12 months and has ≈{cx} decision points; its most complex methods are {m1} (L{a}–{b}) and {m2} (L{c}–{d})." For drift: "New module `{m}` (+{kloc} KLOC); {pct}% of its inbound dependencies use its api package; rule divergences per KLOC {a} → {b}." The whole report therefore works with zero LLM calls, and that is the strongest possible answer to the Efficiency criterion.

## Before and after AI: two axes, fixed partitions, honest claims

The best causal evidence comes from two MSR 2026 difference-in-differences studies with matched controls. After Cursor adoption, **static-analysis warnings rose about 30% and code complexity about 41%, persistently**, while velocity gains dissipated after two months ([He et al.](https://arxiv.org/html/2511.04427v3)). In agent-first repos, commits rose +36.3% and lines added +76.6%, with warnings +17.7% and cognitive complexity +34.9%. The duplication effect was not significant ([Agarwal et al.](https://arxiv.org/html/2601.13597v2)). GitClear's duplication and "moved lines" trends are vendor data with no method for identifying AI authorship ([GitClear](https://gitclear.com/the_ai_code_quality_maintainability_gap)). Cite them as ecosystem context only. Three repos with no control group cannot reproduce a DiD, so the panel is descriptive. It shows both vertical lines (the sponsor's 2025-03 cut and the detected adoption date: Artemis 2025-12, Graylog 2026-01, Camunda 2025-07), normalises per KLOC, and compares AI-attributed with no-signal commits within size bins.

Each transition is scored on two orthogonal axes, which is what "drift isn't automatically bad" requires. **Size** is growth share and restructure share per month. **Direction** is four erosion flags, each tested against the 90th percentile of the repo's own pre-AI, non-structural transitions (median + 2×MAD when there are fewer than about 8 transitions):

| Flag | Indicator |
|---|---|
| E1 | Rule divergences per KLOC rise by more than baseline p90, or by more than 10% relative |
| E2 | New mutual (two-way) module pairs |
| E3 | New edges into other modules' service/repository/web per 100 new classes |
| E4 | Upward-layer edges per KLOC, or core → feature edges, rising |

**Stable** means growth and restructure shares at or below p75 and no flags. **Growing** means more growth or new modules, no flags, and new modules receiving ≥80% of their inbound edges through api/domain/dto. **Noticeable** means one flag. **High** means two or more flags. If structural-event commits explain the change and the fixed-partition recomputation attributes ≥50% of it to re-partitioning, the card gets a **"Planned restructuring (#PR, date)" badge** and is labelled on the old-partition numbers. Anchor the reading against the literature: patch-to-patch a2a averages 96–98% and minor releases 84–88% ([Le et al., MSR 2015](https://jgarcia.ics.uci.edu//wp-content/uploads/arcade_msr_2015.pdf)), and a Decoupling Level change of ≥10 points "almost always" reflects real architectural change ([Mo et al., ICSE 2016](https://www.cs.drexel.edu/~yc349/papers/2016/icse2016-DL.pdf)). Skip DL itself. It needs a design-rule hierarchy, which is 3–5 risky hours. Propagation cost is size-sensitive and fell steadily as Artemis doubled, so it must never be sold as "decoupling improved". Key-change bullets come from fixed templates over the transition diff, each linked to an edge's lines or a commit. On Artemis the spike already yields "New module nebula; new two-way edge nebula⇄lecture" (2026-01) and "core→atlas" at HEAD, an inverted dependency ([drift_by_anchor.csv](file:///home/claude/hackatum/scripts/track_c_drift/out/drift_by_anchor.csv)).

Applied to Artemis, a provisional reading (the rules above are not yet run in code) labels 2024-10 and 2026-07 "Planned restructuring", 2026-10 and HEAD "Growing" (growth of 22.8% per transition, far above the pre-AI 2.2–11.3%, with falling divergence density), and most pre-AI quarters "Stable". The headline the data supports is that **the agent era changed the volume, not (yet) the rule conformance.** Phrase claims as "after adoption, X changed from a to b per KLOC", "AI-attributed commits (a lower bound) are larger and carry 14% of growth", "no evidence of agents deleting tests", and "consistent with / unlike published DiD estimates". Never write "AI caused", "X% AI-written", or anything that treats Hyperion, which is an AI *feature*, as AI-generated risk. Emerging hotspots are an optional add-on: z = (r_recent − r_prior)/√(r_prior + 1) ≥ 3 for the last 3 months against the prior 9, with r_recent ≥2 commits/month, new files and structural commits excluded, and a rising complexity/LOC between END and END−3 months. Hotspots normally live a median of 3.3 years ([Muzammil et al.](https://arxiv.org/html/2602.13170v1)), so "emerging" should be rare and is worth flagging.

## Two contracts to agree with the team today

### The finding record (Track C → Stage 7, and the input to Stage 6)

The id is stable across snapshots: it holds repo, type and sorted target node IDs, but no SHA. Drift can then track the same finding over time, and run identity lives in `run`.

```json
{
  "schema": "trackc.finding/1",
  "id": "string  // <repo>/<type>/<sorted target node ids>",
  "run": {"end_sha": "string", "snapshot_sha": "string", "snapshot_date": "YYYY-MM-DD", "params_hash": "string", "stage3_version": "string"},
  "dimension": "boundaries | hotspots | drift",
  "type": "rule_violation | cycle_break | upward_dependency | hotspot | contract_coupling | drift_transition",
  "title": "string  // deterministic one-liner",
  "targets": [{"node_id": "string", "kind": "module | file | class | method | edge", "role": "string"}],
  "facts": [{"key": "string", "value": "number | string", "unit": "string", "threshold": "string|null", "source": "string"}],
  "evidence": [{"id": "E1", "path": "string", "start_line": 0, "end_line": 0, "snapshot_sha": "string", "blob_sha": "string", "role": "string", "edge_id": "string|null"}],
  "rule": {"id": "string", "source": "repo_archunit | declared_build_deps | convention | baseline", "ref": {"path": "string", "start_line": 0, "end_line": 0}},
  "priority": {"inputs": {}, "formula": "string", "score": 0.0, "tier": "critical | high | medium | low", "rank": 0},
  "robustness": {"windows_present": ["9m","12m","15m"], "snapshots_present": ["YYYY-MM-DD"]},
  "trend": [{"snapshot_date": "YYYY-MM-DD", "key": "string", "value": 0}],
  "ai_context": {"ai_strict_share_target": 0.0, "ai_strict_share_repo": 0.0, "note": "explicit trailers only; lower bound"},
  "confidence": "high | medium | low",
  "caveats": ["string"],
  "judgement": {"verdict": "string", "confidence": "string", "claim": "string", "fix": "string",
                "responsibilities": [], "citations": [{"path": "string", "start_line": 0, "end_line": 0, "snapshot_sha": "string"}],
                "facts_used": [], "status": "verified | fallback | insufficient_evidence | not_judged",
                "model_id": "string", "prompt_version": "string", "cache_key": "string", "votes": {}}
}
```

The filled example below comes from the spike's [finding_examples.json](file:///home/claude/hackatum/data/track_c_spike/finding_examples.json) with the new fields added. The priority values are illustrative until `rank.py` runs, and the import line itself dates from 2026-05-25, when the file still lived in `shared/service`.

```json
{
  "schema": "trackc.finding/1",
  "id": "artemis/cycle_break/C:admin|C:foundation",
  "run": {"end_sha": "d8fc4519563de28366e80edd77d2020a2c7a5157", "snapshot_sha": "d8fc4519563de28366e80edd77d2020a2c7a5157",
          "snapshot_date": "2026-11-27", "params_hash": "tbd", "stage3_version": "regex-spike-0"},
  "dimension": "boundaries",
  "type": "cycle_break",
  "title": "One import ties the client base module foundation into a cycle with admin",
  "targets": [
    {"node_id": "C:foundation", "kind": "module", "role": "source"},
    {"node_id": "C:admin", "kind": "module", "role": "target"},
    {"node_id": "F:src/main/webapp/app/foundation/service/base-api-http.service.ts", "kind": "file", "role": "offender"}
  ],
  "facts": [
    {"key": "weak_edge_import_stmts", "value": 1, "unit": "import statements", "threshold": "<=3", "source": "stage3.module_edges"},
    {"key": "reverse_edge_import_stmts", "value": 216, "unit": "import statements", "threshold": null, "source": "stage3.module_edges"},
    {"key": "foundation_importing_files", "value": 1286, "unit": "files", "threshold": null, "source": "stage3.file_edges"},
    {"key": "foundation_fan_in_modules", "value": 33, "unit": "modules", "threshold": null, "source": "stage3.module_edges"},
    {"key": "foundation_instability", "value": 0.015, "unit": "Ce/(Ca+Ce)", "threshold": "<=0.10 (base module)", "source": "stage5.metrics"},
    {"key": "imported_symbol", "value": "HttpMethod (enum)", "unit": "", "threshold": null, "source": "stage3.edge"}
  ],
  "evidence": [
    {"id": "E1", "path": "src/main/webapp/app/foundation/service/base-api-http.service.ts", "start_line": 1, "end_line": 1,
     "snapshot_sha": "d8fc4519563de28366e80edd77d2020a2c7a5157", "blob_sha": "tbd", "role": "offending import", "edge_id": "tbd"},
    {"id": "E2", "path": "src/main/webapp/app/foundation/service/base-api-http.service.ts", "start_line": 40, "end_line": 42,
     "snapshot_sha": "d8fc4519563de28366e80edd77d2020a2c7a5157", "blob_sha": "tbd", "role": "use site", "edge_id": null},
    {"id": "E3", "path": "src/main/webapp/app/admin/metrics/metrics.model.ts", "start_line": 83, "end_line": 89,
     "snapshot_sha": "d8fc4519563de28366e80edd77d2020a2c7a5157", "blob_sha": "tbd", "role": "imported declaration", "edge_id": null}
  ],
  "rule": {"id": "base-module-no-feature-imports", "source": "convention", "ref": null},
  "priority": {"inputs": {"blast_radius_files": 1286, "fix_cost_import_stmts": 1, "strong_stmts": 216},
               "formula": "gate weak<=3 and strong/weak>=10; pr(blast)*pr(strong_stmts)", "score": 0.97, "tier": "critical", "rank": 2},
  "robustness": {"windows_present": [], "snapshots_present": ["2026-07-01", "2026-10-01", "2026-11-27"]},
  "trend": [],
  "ai_context": null,
  "confidence": "high",
  "caveats": ["regex import parse; tsconfig paths beyond app/* not resolved", "snapshots_present checked by git show at 2026-07-01 and 2026-10-01"],
  "judgement": {"verdict": "misplaced_type", "confidence": "high",
    "claim": "`foundation` is imported by 1286 client files from 33 modules, yet line 1 of base-api-http.service.ts imports `HttpMethod` from the admin metrics model, closing a cycle against 216 admin-to-foundation imports. `HttpMethod` (lines 83-89) is a generic list of HTTP verbs with nothing admin-specific in it.",
    "fix": "Move `HttpMethod` into foundation and let metrics.model.ts import it from there; this removes the only foundation-to-admin import.",
    "responsibilities": [],
    "citations": [{"path": "src/main/webapp/app/foundation/service/base-api-http.service.ts", "start_line": 1, "end_line": 1, "snapshot_sha": "d8fc4519563d"},
                  {"path": "src/main/webapp/app/admin/metrics/metrics.model.ts", "start_line": 83, "end_line": 89, "snapshot_sha": "d8fc4519563d"}],
    "facts_used": ["foundation_importing_files", "foundation_fan_in_modules", "weak_edge_import_stmts", "reverse_edge_import_stmts", "imported_symbol"],
    "status": "verified", "model_id": "tbd", "prompt_version": "judge-v1", "cache_key": "tbd", "votes": {"misplaced_type": 3}}
}
```

### What Track C needs from Track A's Stage 3 model

| # | Requirement | Why Track C needs it |
|---|---|---|
| 1 | **Node types**: module (with `area` server/client), file, class/type (Java FQN; TS file-level is enough), method only for hotspot files (name, start, end) | Module findings, hotspot evidence spans |
| 2 | **Node attributes**: path, lang, kind (prod/test/generated), layer from path (`api`, `domain`, `dto`, `repository`, `service`, `web`, `config`, other), LOC, `blob_sha` | Rule checks; blob-keyed caching |
| 3 | **Stable IDs** across snapshots: `S:<module>`, `C:<module>`, `F:<canonical path>` via the Stage 1 path_map, class = FQN | Drift tracking, stable finding ids, Robustness |
| 4 | **Edge types** kept apart: `import`, `import_static`, `import_type_only` (TS), `dynamic_import` (lazy routes are routing, not coupling), `extends/implements`, `rest_call` (client file:line → endpoint method file:line, verb + normalised path); calls optional | Cycle breakers need static imports only; Understandability needs REST edges |
| 5 | **Edge evidence**: source path + line of each import statement, statement multiplicity, `snapshot_sha` | Every fact must be clickable |
| 6 | **Wildcard imports** = one edge to the package node, flagged `wildcard=true`, never expanded to all classes | Expansion faked a PC drop of 0.273 → 0.101 on Artemis |
| 7 | **Known recall gaps flagged**: same-package references (optional symbol-table pass), Javadoc-only imports (flag `unused` if detectable), constant-built Spring paths | Honest caveats; layer-rule allowlists |
| 8 | **Package → module map per snapshot** (`module_map.csv`), including the 2024-01 layered root `de.tum.in.www1.artemis`, client module = first directory under `app/`, Camunda = Maven module from `pom.xml` | Every drift number, and the fixed-partition decomposition |
| 9 | **Intended-architecture inputs** where they exist: Artemis ArchUnit subclasses + their ignore lists; Camunda declared Maven dependencies; any dependency-cruiser/ESLint boundary config | `rule_violation` findings with `rule.source = repo_*` |
| 10 | **Generated code** (`app/openapi`, `@generated`) kept as tagged nodes, excluded from findings | 438 Artemis files would otherwise appear as a pure sink |
| 11 | **Deterministic output**: sorted CSV/JSONL `nodes`, `edges`, `module_map` per snapshot, plus a version hash | Byte-identical reruns |

## Twenty hours, in order, with a drop list

The spike already contains most of the logic as regex scripts. They are Artemis-specific (package roots and module-from-path rules are hard-coded), and they are the fallback if Stage 3 slips.

| Asset | What it gives | Runtime on Artemis |
|---|---|---|
| [scripts/track_c_spike/java_graph.py](file:///home/claude/hackatum/scripts/track_c_spike/java_graph.py) | Java imports → modules, Ca/Ce/I, SCCs, bidirectional pairs with weak-edge evidence, non-API cross-module imports, layer violations, ArchUnit-guarded module list | 5.6–8.2 s |
| [ts_graph.py](file:///home/claude/hackatum/scripts/track_c_spike/ts_graph.py) | Angular module graph, static vs dynamic imports, fan-in, bidirectional pairs | 2–4 s |
| [rest_link.py](file:///home/claude/hackatum/scripts/track_c_spike/rest_link.py) | Spring endpoints + Angular call sites, matched | 1.4 s |
| [history_metrics.py](file:///home/claude/hackatum/scripts/track_c_spike/history_metrics.py), [method_spans.py](file:///home/claude/hackatum/scripts/track_c_spike/method_spans.py) | Hotspots per window and side, robustness Jaccard, 24-month coupling, test signals; brace-matched method spans | <1 s each |
| [run_all.sh](file:///home/claude/hackatum/scripts/track_c_spike/run_all.sh) | Reproduces all spike outputs, including `git archive` snapshots | ≈15 s/snapshot + archive |
| [scripts/track_c_drift/module_graph_drift.py](file:///home/claude/hackatum/scripts/track_c_drift/module_graph_drift.py) (+ `violations_breakdown.py`, `projected_partition.py`, `rework14.py`) | 15-snapshot module graphs, a2a/cvg, growth/restructure shares, PC, Q, violations/KLOC, fixed-partition check, 14-day rework | ≈8 s for all snapshots |
| [data/track_c_spike/](file:///home/claude/hackatum/data/track_c_spike/) `{HEAD,2025-03-01,2024-01-01}/` + `finding_examples.json`; [scripts/track_c_drift/out/](file:///home/claude/hackatum/scripts/track_c_drift/out/) | All CSV/JSON results cited above | n/a |
| [data/artemis/analysis/](file:///home/claude/hackatum/data/artemis/analysis/) | Stage 1 tables: `file_changes_canonical.csv.gz`, `noise_commits.csv`, `ai_signal_commits.csv`, `window_compare.csv`, `test_deletions.csv`, `monthly_first_parent.csv` | n/a |

| Hours | Work | Output |
|---|---|---|
| 0–1 | Agree the Stage 3 checklist with Track A and the finding schema with Track B. Open the portal's model list. Timing pass on a laptop: `lizard -t 8`, `scc`, optionally PMD on one module | Frozen contracts, model tier map |
| 1–4 | `stage5/graph.py` + `rules.py`: port `java_graph.py`/`ts_graph.py` onto Stage 3 output (spike regex as fallback). Parse ArchUnit subclasses and ignore lists. Emit `rule_violation`, `cycle_break`, `upward_dependency` | D1 findings for Artemis |
| 4–6 | `hotspots.py`: lizard CCN (branch tokens as fallback), server/client lists, method spans, 9/12/15-month badges | D2 findings |
| 6–7 | `rank.py`: percentiles, weights, tiers, stable ids, per-type cap; `robustness.json` | Ranked `findings.json` handed to Track B |
| 7–10 | `stage6/`: packet builder, schema, validator V1–V8, cache, templates. Pilot 20 Artemis findings × 2 fresh runs; tune the prompt on validator rejections | Verified judgements, rejection rates, α |
| 10–11 | Integration with Track B: clickable evidence, judgement status labels | End-to-end demo on Artemis |
| 11–14 | Drift: generalise `module_graph_drift.py` to Stage 3 for 14 snapshots, structural badge, fixed partition, E1–E4 labels, key-change templates; change-process panel from Stage 1 tables | Bonus charts 1–3 |
| 14–15 | C4 drift judgements and C1 module summaries | Bonus text, newcomer summaries |
| 15–18 | Graylog, then Camunda: module resolvers (Maven declared deps as rules; React fetch/axios call-site patterns for REST); rerun | 3 repos |
| 18–19 | Two fresh full runs; print Jaccard, Kendall τ, α and validator rates in the report | Robustness evidence |
| 19–20 | Buffer, demo script, the "what we deliberately did not do" slide (SonarQube, DL, SAST, per-class "untested") | Pitch |

**If time runs short, drop in this order:** (1) the Security letter (OSV + Gitleaks); (2) C1 LLM module summaries (use templates); (3) Camunda (keep Graylog); (4) `contract_coupling` findings; (5) segmented-regression fits (keep the descriptive two-line chart); (6) emerging hotspots; (7) k=3 voting (single Sonnet calls for everything); (8) cognitive complexity per KLOC in the drift chart. **Never drop** the repo-rule finding, the hotspot list with method spans, stable ids plus the cache, the validator with template fallback, the structural-event badge and fixed-partition decomposition, or per-KLOC normalisation.

## Conclusion

The research changes where the difficulty sits. Detecting problems in Artemis is cheap and nearly solved by regex in seconds. What makes a finding credible to a judge is provenance, and the strongest provenance is the repository's own maintainers. A violation of `AbstractModuleAccessArchitectureTest`, or a single import that closes a cycle against 216, carries its justification with it. The LLM's job then shrinks to the one thing static analysis cannot do: say whether a dependency is a misplaced type, a missing API or legitimate wiring, and name the concerns a hotspot mixes, with line ranges that a validator checks mechanically. That narrow role is also what makes "run twice, same top findings" an engineering guarantee rather than a hope.

The bonus question has a less obvious answer than the sponsor's framing suggests. On Artemis, the two largest architecture shocks are planned maintainer refactorings, the real AI adoption arrives nine months after the sponsor's cut, and conformance per KLOC held while server production code grew 2.4× (184 → 437 KLOC since the cut). A team that shows this with fixed-partition numbers and both adoption lines will look more rigorous than one that finds "AI drift" in every chart. The main open risk is not methodological. It is whether Track A's Stage 3 graph reproduces the regex numbers, and whether Graylog and Camunda yield rules as clean as Artemis's ArchUnit tests. Both should be checked within the first four hours.
