# Rank deterministically, explain sparingly, click through to code

## 1. Executive summary

Recommended approach for Stage 4 (Visualize) and Stage 7 (Judge) in 10 bullets:

1. **Open on the ranked findings list, not the graph.** The first screen is a top-10 list of findings next to a module-level architecture graph of about 20–40 nodes. Every finding card is one click from its highlighted graph region and its exact code lines. This closed loop is the gap in the market. Among the tools reviewed, only commercial ones (SonarQube, NDepend, CodeScene) go from finding to source, and none of the open-source or AI tools documents a jump from finding to graph region to specific lines ([Sonar community](https://community.sonarsource.com/t/architecture-analysis-in-sonarqube-server-2026-4/186120), [NDepend](https://www.ndepend.com/docs/visual-studio-dependency-graph)).
2. **Aggregate first and never draw a flat file graph.** Camunda has about **16,651 Java files** and Artemis about 6,504 (raw counts from the notes). Mature tools show modules first, colour them by a quality metric, let users drill down on demand, and draw edges only on hover or selection. NDepend auto-clusters above 20 children and caps a view at about 1,000 elements. Copy both rules ([NDepend](https://www.ndepend.com/docs/visual-studio-dependency-graph), [CodeScene](https://codescene.io/docs/guides/technical/hotspots.html)).
3. **Use two views with evidence behind them, plus a table.** A deterministic treemap ("where is the mass, where is the heat") and a layered dependency graph ("who depends on whom"). Add a sortable table, because the CodeCity experiment found tables do as well as or better than the visual tool for precise "top N" lookups ([Wettel et al., ICSE 2011](https://www.inf.unibz.it/~rrobbes/p/ICSE2011-codecity.pdf)).
4. **Stack:** React + Vite. d3-hierarchy treemap drawn on Canvas. Cytoscape.js 3.35 with compound nodes (nodes that contain other nodes). elkjs layered layout, **precomputed at build time** so positions never change between runs. Shiki for the read-only code pane. Colours: cividis (sequential) and Okabe-Ito (categorical), both safe for colour-blind viewers.
5. **Judge only two dimensions:** (D1) *Coupling and boundary violations*, i.e. cycles, divergences from the intended architecture, and hub modules. (D2) *Change hotspots*, i.e. churn × complexity plus files that keep changing together. Both are deterministic. An optional third, *Responsibility mixing* ("mixes orchestration and persistence"), is the one place an LLM is needed. It is only applied to findings already in the top K.
6. **The score is arithmetic. The LLM nudges and explains.** `base = 0.5·Severity + 0.3·BlastRadius + 0.2·ChangePressure`, built from percentiles. The LLM can move a score by at most ±0.05, using the median of 3 samples. Ties break deterministically. The top 5 therefore cannot be reshuffled by LLM noise.
7. **Ground every LLM sentence.** The LLM gets numbered facts (F1…) and evidence spans (E1…) and must cite only those IDs. Output is a strict JSON schema. A verifier rejects any cited ID, line range or number that is not in the inputs. This follows the CodeRabbit/Qodo "verification agent / judge agent" pattern ([CodeRabbit](https://dev.to/coderabbitai/how-coderabbits-agentic-code-validation-helps-with-code-reviews-nak), [Qodo](https://docs.qodo.ai/code-review)).
8. **Prove robustness with numbers on screen.** Cache responses keyed by `sha256(model + prompt_version + facts + excerpt)`, so a cached replay matches 5/5. For an uncached run and a perturbation run (drop 5% of commits), show overlap@5, RBO (p=0.9) and Kendall τ. Temperature 0 is not reproducible on hosted APIs ([Atil et al.](https://arxiv.org/abs/2408.04667v5), [Thinking Machines](https://thinkingmachines.ai/blog/defeating-nondeterminism-in-llm-inference/)).
9. **Budget:** a full judged run (3 repos × 2 snapshots × 30 candidates × 3 samples) costs about **$4–6.5 on Sonnet 5.5, roughly €3.5–5.6**. That is under 5% of the 150 €/day budget. The real cost risk is development loops and thinking tokens, not the demo run.
10. **Standout idea and bonus:** build the **"what to fix first" ripple view**. Click a finding and its transitive dependents light up, with a count such as "a change here can reach 412 files in 9 modules". It is deterministic, takes about 3–4 hours, and proves Actionability and Traceability in one gesture. For the bonus, show a pre/post March 2025 toggle on the same layout that labels each piece of drift *intended* or *unintended*. Examples: Camunda's new edges are intended by the 8.8 unification, and Artemis edges that break its ArchUnit rule are unintended.

---

## 2. Market scan tables

### 2a. Visualisation tools

| Tool | Approach | Strengths | Weaknesses | What we steal |
|---|---|---|---|---|
| **CodeScene** | Folders drawn as nested circles, files coloured by a metric (red = low Code Health); aspects such as hotspots, defects, costs ([docs](https://codescene.io/docs/guides/technical/hotspots.html)) | Ranked refactoring targets instead of "a list of 5.000 items"; coupling lines appear only on hover and lock on click ([docs](https://codescene.io/docs/guides/technical/hotspots.html)) | Commercial; going from map to specific lines needs separate X-Ray views ([X-Ray](https://codescene.ta.philips.com/docs/guides/technical/xray.html)) | Hotspot = churn × low health; edges only on hover; short ranked list |
| **SonarQube Architecture** (Server 2026.4) | Zero-config "structure graph" grouped by module or package and ordered left to right; intended vs actual architecture; "tangles" of overlapping cycles ([Sonar community, Jul 2026](https://community.sonarsource.com/t/architecture-analysis-in-sonarqube-server-2026-4/186120)) | Each deviation becomes an issue with an exact source location ([same](https://community.sonarsource.com/t/architecture-analysis-in-sonarqube-server-2026-4/186120)) | Commercial editions only; whether issues highlight back in the graph is **not documented** | Left-to-right layered module graph; violations as issues with file:line |
| **Structure101 → Sonar** | (Historically levelised structure maps and DSM; *unverified this session*) | — | No longer sold, being folded into Sonar ([Sonar](https://sonarsource.com/structure101)) | Treat cycle groups as a first-class finding |
| **NDepend** (.NET) | Dependency graph, DSM, treemap ([docs](https://www.ndepend.com/docs/visual-studio-dependency-graph)) | Picks the level by app size, aims for about 1,000 elements; auto-clusters above 20; double-click an edge to see the methods behind it; rule → graph export ([docs](https://www.ndepend.com/docs/visual-studio-dependency-graph)) | .NET only | Cap of about 1,000 visible elements; "click an edge to list the references behind it" |
| **Sonargraph** | Desktop dependency views; cyclic groups; Zügel MCP server that exports violations to AI agents ([hello2morrow](https://www.hello2morrow.com/products/sonargraph)) | Many languages incl. Java and TS | Desktop tool; how violations map to source is not described | Export architecture violations as machine-readable facts for the LLM |
| **CodeCharta** (OSS) | 3D city, treemaps, radial treemap, sunburst; area, height and colour each mapped to a metric ([releases](https://github.com/MaibornWolff/codecharta/releases)) | Explicit, configurable metric-to-visual mapping; containment layouts avoid edges | Dependency view still "experimental" | Explicit encoding legend; treemap as the overview |
| **Emerge** (OSS) | D3 force graph, Louvain community colouring, cluster hulls, SLOC × fan-out risk heatmap ([repo](https://github.com/glato/emerge)) | Zero-install single HTML output; live search | Force layout turns into a hairball at scale; low activity; no line-level links | Single static HTML deliverable; colouring by community |
| **dependency-cruiser** (OSS, JS/TS) | Rules as config; violations rendered in graphics or as lint text ([repo](https://github.com/sverweij/dependency-cruiser)) | CI-friendly, good for the TS frontends | Large-repo handling not documented | Rule violations drawn on the graph *and* listed as text |
| **Gource** | Animated history tree ([repo](https://github.com/acaudwell/Gource)) | Strong visual opener | Shows no quality data | At most a 20-second intro clip |
| **CodeBoarding** (OSS) | Static analysis (LSP) for edges, LLM for component names; Mermaid diagrams; `--depth-cap` 3; PR impact view ([repo](https://github.com/CodeBoarding/CodeBoarding)) | Small set of named components that a newcomer can read | Edges are static but naming is LLM-dependent | LLM names and summarises modules; *edges stay deterministic* |
| **DeepWiki** | Generated wiki and diagrams with Q&A; 30-page budget; steering file `.devin/wiki.json` ([docs](https://docs.devin.ai/work-with-devin/deepwiki)) | Narrative onboarding text | Line-level traceability not documented | One-paragraph module "cards" for newcomers |
| **CodeSee** | Code maps; acquired by GitKraken May 2024 ([GitKraken](https://www.gitkraken.com/blog/gitkraken-launches-devex-platform-acquires-codesee)) | — | Standalone maps were folded into another product | Warning: a map with no actionable findings is not a product |
| **Moderne / OpenRewrite** | Recipe data tables → charts; `PrintMavenAsDot` emits the Maven module graph ([OpenRewrite](https://docs.openrewrite.org/recipes/maven/utilities/printmavenasdot)) | Cheap, exact Maven module graph | Platform-centric | Ask Stage 2 for the Maven/Gradle module graph as the L1 skeleton |

### 2b. Ranking and AI-review tools

| Tool | Approach | Strengths | Weaknesses | What we steal |
|---|---|---|---|---|
| **CodeScene hotspots** | Change frequency AND low Code Health (1–10 from 25+ biomarkers), then re-ranked by coupling, number of developers and coordination bottlenecks ([docs](https://codescene.io/docs/guides/technical/hotspots.html), [Code Health](https://codescene.io/docs/guides/technical/code-health.html)) | Backed by evidence: "Code Red" reports 15x more defects in low-quality code across 39 codebases ([arXiv 2203.04374](https://arxiv.org/abs/2203.04374)) | Weights are proprietary; band thresholds (≥9 / 4–8.9 / <4) **unverified** | Hotspot formula; alert only on deltas ≥ a threshold (CodeScene uses 0.1) |
| **SonarQube SQALE** | Debt = Σ remediation minutes per rule; ratio = debt / (30 min × LOC); A–E at 5/10/20/50% ([metrics](https://docs.sonarsource.com/sonarqube-server/user-guide/code-metrics/metrics-definition)) | Pure arithmetic, reproducible; "worst issue present" ratings are stable | Rates rule violations, not architecture | Fixed `remediation_minutes` per finding type, giving an effort estimate without an LLM |
| **NDepend debt + interest** | Debt and annual interest per rule; **breaking point = debt / interest**; severity derived from interest ([docs](https://www.ndepend.com/docs/technical-debt)) | Behaves like an ROI ranking key ("fix first") | Per-rule formulas are hand-tuned | A "fix-first" ordering: interest proxied by churn × blast radius |
| **Sonargraph SDI** | Effort to break all package cycles, counted as places to change ([SD Times](https://sdtimes.com/hello2morrow/sonarj-knows-your-java-applications-structural-debt-index)) | Turns cycles into an effort figure | Exact weighting **unverified** | Number of feedback edges to cut, as cycle severity |
| **Lattix / Lakos / MacCormack** | NCCD, propagation cost (average transitive impact), Martin I/A/D ([Lattix](https://docs.lattix.com/lattix/userGuide/Metrics.html)); visibility matrix and core–periphery ([SciTools](https://docs.scitools.com/architectures/Visibility_Matrix_Cores.html)) | Deterministic structural metrics at system level | System-level numbers that need translating into findings | Transitive fan-in as the "blast radius" (also feeds the ripple view) |
| **Arcan** | Smells: unstable dependency, hub-like, cyclic; severity per smell; criticality = mean PageRank (d=0.85) ([Fontana et al.](https://ceur-ws.org/Vol-2978/msr4sa-paper2.pdf)) | Ranking key that is published and reproducible | Academic tooling | Severity per smell × PageRank of the affected nodes |
| **GitHub Copilot code review** | Agentic retrieval of context, blending CodeQL and linters with the LLM "for consistent findings" ([changelog Oct 2025](https://github.blog/changelog/2025-10-28-new-public-preview-features-in-copilot-code-review-ai-reviews-that-see-the-full-picture/)); adaptive effort; regex-first secret detection ([Nov 2026](https://github.blog/changelog/2026-11-17-copilot-code-review-adaptive-effort-secret-detection-and-more)) | Deterministic detectors run first | Reviews PRs, not repos | Run deterministic detection first; LLM effort proportional to risk |
| **CodeRabbit** | ast-grep plus linters feed a curated list to the model; a verification agent "checks and grounds" feedback ([dev.to](https://dev.to/coderabbitai/how-coderabbits-agentic-code-validation-helps-with-code-reviews-nak)) | The harness "sets the standard of evidence for a finding" ([blog](https://coderabbit.ai/blog/how-coderabbits-agentic-code-validation-helps-with-code-reviews)) | Agentic and expensive | A verifier step that rejects claims without evidence |
| **Qodo** | Parallel specialist agents; a judge agent merges, dedups and drops low-confidence findings; each finding states what, why and how to fix ([docs](https://docs.qodo.ai/code-review)) | Clear finding format | Confidence thresholds not published | Dedup plus confidence filter; card layout of what / why / fix |
| **Greptile** | Down-ranks comment types the team ignores; never suppresses security or correctness ([docs](https://www.greptile.com/docs/how-greptile-works/nitpicks.md)) | Feedback loop | Needs PR history | A short "never demote" list (cycles that cross module boundaries, security-rule violations) |

---

## 3. Technology recommendation

Build Stage 4 as a **static single-page app (React + Vite + TypeScript)**. It loads one precomputed JSON bundle per repo and snapshot and needs no backend during the demo. It is zero-install, like Emerge's single-HTML output, and a static site cannot fail live. Library choices and reasons:

| Need | Pick | Why | Rejected |
|---|---|---|---|
| Overview of all files | **d3-hierarchy 3.1.3** (`treemap`) + Canvas, **d3-scale-chromatic** | Deterministic for a given input; about 1–2 hours to build; Canvas copes with tens of thousands of rectangles | 3D city with deck.gl 9.4: scales, but occlusion and navigation cost hours. CodeCity's gains were on overview tasks ([ICSE 2011](https://www.inf.unibz.it/~rrobbes/p/ICSE2011-codecity.pdf)), which a 2D treemap also serves |
| Dependency graph | **Cytoscape.js 3.35.0** (MIT, published 2026-11-10) with compound nodes | Module ⊃ package ⊃ file maps directly onto compound nodes. Canvas is fine below about 1k elements. The WebGL preview ran ~1,200 nodes / 16k edges at over 100 FPS versus about 20 FPS on Canvas ([Cytoscape blog](https://blog.js.cytoscape.org/2025/01/13/webgl-preview/)) | Sigma 4 + Graphology: best raw scale but no compound nodes ([perf guide](https://www.sigmajs.org/how-to/technical/performance/)). React Flow: DOM-based, built for tens of nodes ([docs](https://reactflow.dev/learn/advanced-use/performance)). G6 v5: large API change from v4 |
| Layout | **elkjs 0.12.2** layered (Sugiyama), run **in Node at build time** with positions saved to JSON | Layered layout gives the SonarQube-style left-to-right reading; computed once offline, so stable by construction ([elkjs](https://github.com/kieler/elkjs)) | fcose: randomises by default and makes no determinism guarantee ([fcose](https://github.com/iVis-at-Bilkent/cytoscape.js-fcose)). Keep it only as a fallback, with cached positions |
| Code pane | **Shiki 4.6.0**, plus a GitHub permalink at the snapshot SHA with `#L120-L188` | Light, VS Code-quality read-only highlighting | Monaco 0.58 is multi-MB and needs worker setup. *Shiki transformer and Monaco API names are unverified against current docs* |
| Drill-down | Write your own expand/collapse: swap in the next-level JSON | `cytoscape-expand-collapse` 4.1.1 was last published in 2024; its compatibility with the WebGL renderer is **unverified** | — |
| Stage 7 engine | **Python**: pydantic (schema), the `rbo` package, `scipy.stats.kendalltau`, Anthropic SDK structured outputs | Same language as the likely Stage 5 code; constrained decoding guarantees the JSON shape ([Claude docs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)) | Pairwise LLM ranking: see section 5 cost |

Two technical constraints to plan around. First, Cytoscape's WebGL renderer supports **no dashed edges and no gradients** ([Cytoscape blog](https://blog.js.cytoscape.org/2025/01/13/webgl-preview/)), so encode violations by colour and width, not dash pattern. Second, Claude's JSON outputs **cannot be combined with the Citations feature** (it returns a 400 error) ([Claude docs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)), so grounding uses an `evidence_ids` array plus your own verifier.

---

## 4. Visualisation design

### Levels (semantic zoom, meaning the level of detail changes as you zoom)

| Level | Unit | Typical count | Source of grouping |
|---|---|---|---|
| L0 Repo | Summary card: headline metrics, top 3 findings, snapshot SHA | 1 | — |
| L1 Module | Artemis feature module (`de.tum.cit.aet.artemis.<module>`, ~35); Camunda root Maven module (zeebe, operate, search, service, webapp, …, about 25 roots out of ~170 poms); Graylog Maven module plus top-level package split `org.graylog2.*` / `org.graylog.*` | 20–40 | Build files from Stage 2 |
| L2 Package | Subpackage (Artemis `api`/`domain`/`dto`/`service`/`repository`/`web`) | ≤ 200 per expanded module | Path |
| L3 File/class | File | Shown only inside one expanded package, or as findings' nodes | Path |
| L4 Lines | Line range in the code pane | — | Evidence spans |

Keep **tests out of the main graph**. Artemis has about 515k raw test lines and Camunda about 1.43M. Use tests as evidence instead: ArchUnit tests define the intended architecture, and coverage feeds the scores.

### Views

1. **Findings rail (left, always visible).** Ranked cards: rank, score, dimension icon, a one-line computed headline ("17 incoming deps · cycle via OrderService"), and an "AI" badge on any LLM-written sentence. This is the entry point. A newcomer starts from "what matters" and gets to "where it is" from there.
2. **Architecture graph (centre, default).** L1 modules in an ELK layered layout, left to right, with module boxes coloured by worst finding score. Edges are aggregated with width = log(reference count). Edge colour follows Okabe-Ito: grey = allowed or convergent, **vermillion = divergence** (breaks the intended rule), blue = part of a cycle. Each module shows a one-sentence LLM summary on hover, in the CodeBoarding style (cached, about 100 cheap calls in total).
3. **Hotspot treemap (tab).** Module → package → file. Area = non-test LOC. Colour = hotspot score on **cividis**. Numbered pins mark files that have findings. Sorted by path, not by size, so the layout does not jump.
4. **Table (tab).** Sortable metrics per node (fan-in, fan-out, churn, complexity, finding count). CodeCity showed tables win for precise lookups ([ICSE 2011](https://www.inf.unibz.it/~rrobbes/p/ICSE2011-codecity.pdf)).
5. **Code pane (right, slides in).** The file with the evidence lines highlighted, the cited fact chips, and a "open on GitHub @ SHA" link.

### Encodings (fixed, with a legend shown on every view)

Area = LOC. Sequential colour = score (cividis). Categorical = module (Okabe-Ito, 8 colours, then grey). Edge width = reference count. Diff = Purple-Green diverging scale. Rainbow and jet colour maps are excluded because their luminance is not monotonic ([R Journal 2023](https://journal.r-project.org/articles/RJ-2023-071/)). The rule of drawing edges only between aggregated nodes follows Telea's warning that hierarchical edge bundles become "hard to understand" on very large dependency sets ([Telea](https://webspace.science.uu.nl/~telea001/SoftVis/Dependencies)).

### Interactions

Clicking a finding card highlights its node IDs and edge IDs (everything else dims to 15%), zooms the graph to fit them, and opens the code pane at the first evidence span. **Clicking an edge lists the underlying references** as file:line rows, as NDepend does on double-click. Hover shows a tooltip with the metrics. Search uses `/` to fuzzy-search any node. Breadcrumbs show repo › module › package. The **URL encodes state** (`#/camunda/post/finding/F-007`), so every finding has a permanent link and the demo cannot get lost. The "Ripple" toggle (section 7) is also here.

### Bonus diff view (before/after March 2025)

Snapshots: **pre = last commit ≤ 2025-03-01**, **post = HEAD (late Nov 2026)**. An optional third snapshot, about 2025-10, separates "consolidation drift" from "AI-era drift" (see the AI-signal caveat below). Draw both snapshots on **one shared layout**. Build the union tree of node IDs, size each node by max(LOC_pre, LOC_post), and compute ELK and treemap positions once. A toggle or slider then only recolours, which keeps the mental map. Archambault & Purchase found that keeping the mental map made locating and route-tracing tasks significantly faster, with fewer errors ([Springer](https://rd.springer.com/chapter/10.1007/978-3-642-36763-2_42)). Offer a side-by-side mode as well, since small multiples were faster than animation ([Monash](https://research.monash.edu/en/publications/animation-small-multiples-and-the-effect-of-mental-map-preservati/)). The union-tree trick is my design inference, not a cited method.

Diff encodings: added nodes and edges are solid bluish-green. Removed ones are grey ghosts. Metric deltas use Purple-Green. Each new cross-module edge gets a **reflexion label**: *convergence* (expected and found), *divergence* (found but not expected) or *absence* (expected but not found) ([Murphy et al.](https://www.cs.ubc.ca/~murphy/software/rmtool/rms.html)). Divergences also get an **intended / unintended** tag, which makes "drift isn't automatically bad" visible. Repo by repo:

- **Camunda:** Operate, Tasklist and Optimize moved into the monorepo during 2024. The 8.8 unification was announced on 2025-03-21 ([Camunda blog](https://camunda.com/blog/2025/03/streamlined-deployment-with-camunda-8-8/)), so new edges such as operate/tasklist → `search`/`service` are tagged *intended (8.8 unification)*. Any read-path edge from `service`/`search` into `zeebe/engine` breaks the CQRS rule in `docs/architecture/overview.md` ("bypassing the broker/engine entirely") ([overview.md](https://github.com/camunda/camunda/blob/main/docs/architecture/overview.md)) and is tagged *unintended*.
- **Artemis:** grew from 18 modules (2025-03) to about 33. Any new edge into another module's `service`/`repository`/`web`, rather than its `api`/`domain`/`dto`, breaks `AbstractModuleAccessArchitectureTest` ([source](https://github.com/ls1intum/Artemis/blob/develop/src/test/java/de/tum/cit/aet/artemis/shared/architecture/module/AbstractModuleAccessArchitectureTest.java)).
- **Graylog:** has no ArchUnit. Show the new `graylog-storage-opensearch3` module and the `org.graylog2` → `org.graylog` namespace migration as neutral structural drift.

**AI-risk overlay, honest version.** A treemap mode colours files by the share of commits with disclosed AI `Co-authored-by` trailers, and shows outcome metrics next to it (duplicate-block delta, short-horizon churn). Label it "disclosed AI, lower bound". Around March 2025 there were essentially **zero AI trailers** (Camunda 9, the others 0). The signal becomes material only from late 2025 and 2026, reaching about 28% of Camunda commits in Nov 2026 (measured in the notes). So pre/post March 2025 is really *pre-AI vs early-AI*, and the AI-risk story belongs to the HEAD snapshot. Do not use AI-code detectors: they score about 48–57% accuracy on code, close to chance ([Wang et al.](https://arxiv.org/html/2411.04299v1)). Industry data points to duplication rising (GitClear: blocks of 5 or more duplicated lines up 8x in 2024 ([DevClass](https://www.devclass.com/ai-ml/2025/02/20/ai-is-eroding-code-quality-states-new-in-depth-report/1626250))), but it is correlational and comes from a vendor.

---

## 5. Ranking and judging design

### Dimensions (two core, one optional)

| Dimension | What it captures | Deterministic signals (Stage 5) | Needs LLM? |
|---|---|---|---|
| **D1 Coupling & boundaries** | Cycles (strongly connected components, i.e. groups of nodes that all reach each other), divergences from the intended architecture, hub-like modules | SCC size, feedback edges to cut (Sonargraph-style), divergent reference count, fan-in/out, PageRank (Arcan) | **No** for detection and score. LLM writes the explanation and judges whether a divergence is *intended* given ADR or overview text |
| **D2 Change hotspots** | Code that is complex *and* keeps changing, and files that change together across modules | Relative churn (bot-filtered, normalised by size and time), complexity, LOC, change-coupling breadth, number of distinct authors | **No** for detection and score. LLM writes the explanation |
| *D3 Responsibility mixing (optional)* | "Appears to mix payment orchestration and persistence" | Only weak proxies (LCOM4, how many distinct layers the file imports) | **Yes**: reading code excerpts is the one job deterministic analysis cannot do. Applied only to top-K findings from D1/D2, never a source of new findings |

Relative churn is the right input. Nagappan & Ball found absolute churn a poor defect predictor and relative churn "highly predictive" (89% classification accuracy) ([Microsoft Research](https://microsoft.com/en-us/research/?p=151819)). Filter bots first: renovate, dependabot and github-actions make up 35–55% of Graylog's 2024 commits (measured).

### Scoring formula

Compute this per repo and snapshot, using percentile ranks (p) within the candidate set so a few huge files cannot dominate:

```
S  = severity percentile within the finding type
     D1 divergence: #violating refs | D1 cycle: SCC size × feedback edges
     D1 hub: fan-in + fan-out        | D2 hotspot: p(rel_churn) × p(complexity)
B  = blast radius = p(# transitive dependents of affected nodes)  (Lakos/MacCormack-style)
C  = change pressure = p(rel_churn, last 12 mo)  [D2 uses p(cross-module co-change breadth) instead]

base  = round(0.5·S + 0.3·B + 0.2·C, 2)
delta = median(d1,d2,d3), each d ∈ {-1,0,+1}  (LLM rubric adjustment, 3 samples)
final = clamp(base + 0.05·delta, 0, 1);  shown as score = round(100·final)
order = final desc, base desc, finding_id asc
```

After scoring, apply deterministic post-processing. Merge findings that share 50% or more of their node IDs, keeping the higher one and attaching the others as `related`. Allow at most 2 findings per module in the top 5, so the list covers the codebase. Keep a short **never-demote** list in the Greptile style: cycles that cross module boundaries and violations of security or authorization ArchUnit rules cannot get delta = −1. For a "fix-first" column, add an NDepend-like ROI: `interest ≈ B × C` divided by a fixed `remediation_minutes` per finding type, as in SonarQube ([NDepend](https://www.ndepend.com/docs/technical-debt), [Sonar](https://docs.sonarsource.com/sonarqube-server/user-guide/code-metrics/metrics-definition)). The weights 0.5/0.3/0.2 are a judgement call, not a published standard. Put them in config and show them in the UI.

### LLM prompt strategy

Use **pointwise rubric judging** (each finding scored alone against a rubric), not pairwise comparison. Pointwise and pairwise both reached 85% agreement with humans on MT-Bench, and pointwise scales linearly ([Zheng et al.](https://arxiv.org/pdf/2306.05685)). Judging against a **reference** works best: judge failures fell from 70% (default prompt) to 15% (reference-guided) ([same](https://arxiv.org/pdf/2306.05685)), and Prometheus reached 0.897 Pearson correlation with humans from a rubric plus a reference ([arXiv 2310.08491](https://arxiv.org/abs/2310.08491)). Here, the extracted facts are the reference. One call per finding:

- **System prompt (shared prefix of 512 tokens or more, so it is cacheable):** the rubric; "use only facts F* and spans E*; every claim cites an ID; never state a number that is not in the facts; if evidence is insufficient, return `insufficient_evidence`"; the explanation template (a computed sentence, then an interpretive sentence that starts "It appears to…", then a file and line reference); and one worked example (the PaymentService example).
- **User content:** the finding facts JSON, up to 3 code excerpts of 150 lines or fewer from the evidence spans, one-line summaries of the affected modules, and for drift findings the relevant ADR or overview excerpt.
- **Tasks:** (a) `delta ∈ {-1,0,+1}` with a reason; (b) D3 verdict: the concerns mixed, chosen from an enum (orchestration, persistence, transport/web, validation, authorization, mapping), each tied to a line range; (c) for drift findings, `intent ∈ {intended, unintended, unclear}` with the ADR span cited; (d) a 2–3 sentence explanation; (e) a suggested fix of one or two sentences, e.g. "route through `ExamApi`, injected as `Optional<…Api>`".
- **Verifier (deterministic, after the call):** every cited ID exists; every line range sits inside the file's span; every number in the text matches a fact value (checked by regex); the concern line ranges overlap the excerpts. On failure, retry once, then fall back to the template-only explanation and set confidence to `low`.
- **Bias controls:** fixed-length fact templates against verbosity bias; integer scores from 1–5 or −1/0/+1 to absorb noise; the rank stays arithmetic, which limits self-preference effects ([Zheng et al.](https://arxiv.org/abs/2306.05685)). No extended thinking, or a capped budget, because thinking tokens bill as output.

### Finding JSON schema

```json
{
  "id": "F-ART-007",
  "repo": "ls1intum/Artemis", "snapshot": {"label": "post", "sha": "d8fc4519"},
  "rank": 2, "score": 81, "base": 0.79, "llm_delta": 1,
  "dimension": "coupling_boundaries", "type": "divergence",
  "title": "exam → programming internals bypass ProgrammingApi",
  "facts": [
    {"fid": "F1", "metric": "divergent_refs", "value": 23, "pctl": 0.97},
    {"fid": "F2", "metric": "transitive_dependents", "value": 412, "pctl": 0.91},
    {"fid": "F3", "metric": "rule", "value": "AbstractModuleAccessArchitectureTest: api|domain|dto only"}
  ],
  "llm": {
    "explanation": "...", "concerns_mixed": [], "intent": "unintended",
    "evidence_ids_cited": ["F1","F3","E2"], "model": "sonnet-5.5", "prompt_version": "j3",
    "samples": [1,1,0], "cache_key": "sha256:..."
  },
  "evidence": [
    {"eid": "E2", "file": "src/main/java/de/tum/cit/aet/artemis/exam/service/X.java",
     "lines": [120, 188], "graph_nodes": ["artemis.exam.service.X"],
     "graph_edges": ["artemis.exam->artemis.programming.repository"],
     "permalink": "https://github.com/ls1intum/Artemis/blob/d8fc4519/...#L120-L188"}
  ],
  "confidence": {"level": "high", "evidence_resolved": 1.0, "llm_agreement": "2/3"},
  "suggested_fix": {"text": "...", "remediation_minutes": 240, "source": "llm"},
  "related": ["F-ART-012"], "drift": {"status": "new_since_pre", "rank_pre": null}
}
```

The example values are illustrative only and are not measured results. Fields under `llm` and `suggested_fix.text` render with an "AI" badge, and everything else renders as computed.

### Robustness measurement

Run three experiments per repo and snapshot and show them in a small table on screen:

1. **Cached replay.** This shows system reproducibility and should give overlap@5 = 5/5 and RBO = 1.0.
2. **Uncached rerun.** This measures how stable the judge itself is.
3. **Perturbation.** Drop 5% of commits at random (seeded), or shift the churn window by a week.

Metrics: overlap@5 and @10 as the headline pass/fail, **RBO at p=0.9** as a single top-weighted number that tolerates items missing from one list, and Kendall τ on the top 10 as a secondary order check ([Corsi & Urbano](https://arxiv.org/abs/2406.07121)). The figure that the top 10 carry about 86% of RBO weight at p=0.9 is **unverified**; check it against the `rbo` package before quoting it. Target: overlap@5 ≥ 4/5 under perturbation. Because the LLM delta is at most 0.05, an uncached rerun can only swap findings whose base scores are within 0.10 of each other. Show that bound explicitly. It is why the design is robust by construction, not by luck. Deterministic tie-breaks and coarse rounding of `base` stop decimal noise from flipping ranks.

### Cost estimate

List prices fetched on 2026-11-28 ([Claude pricing](https://claude.com/pricing), [OpenAI](https://developers.openai.com/api/docs/pricing), [Gemini](https://ai.google.dev/gemini-api/docs/pricing)). Workload: 30 candidates × 3 repos × 2 snapshots × 3 samples = **540 calls**, about 2.16M input and 0.22M output tokens at about 4k in / 400 out per call.

**FX assumption (unverified): 1 EUR ≈ 1.16 USD**, so 150 € ≈ $174.

| Item | USD | ≈ EUR |
|---|---|---|
| Judge run, Sonnet 5.5, no caching | $6.48 | €5.6 |
| Same, with prompt caching (1 write + 2 reads per finding) | ~$4.10 | ~€3.5 |
| Same on Haiku 5.5 (dev loop) | $0.32 | €0.3 |
| Top-5 explanations polished on Opus 5.5 (30 calls) | < $1 | < €1 |
| Module summaries (~100 calls, Sonnet) | ~$1 | ~€1 |
| Uncached robustness rerun | +$4–6.5 | +€3.5–5.6 |
| **Demo day total** | **~$12–15** | **~€10–13 (under 10% of budget)** |
| Pairwise alternative (sorting with position swaps, 1,776 calls) | ~$34 Sonnet / ~$68 Opus | — |

The batch API takes another 50% off ([Claude pricing](https://claude.com/pricing)). The risks are 20 or more dev iterations a day (about $130 on uncached Sonnet) and thinking tokens, which can multiply output cost 5–10x. Mitigations: develop on Haiku, keep the response cache always on, and keep a spend ledger with a hard stop at €100. Haiku 5.5's $0.10/$0.50 price looks unusually low and should be re-checked on the day. Whether CHECK24 provides its own gateway or prices is unknown.

---

## 6. Data contract needed from Stages 3, 5 and 6

Three global rules. **Node IDs are canonical dotted paths**, e.g. `artemis.exam.service.ExamService` or `camunda:search/…`, never array indices, so that pre and post snapshots join. Every artefact carries `{repo, snapshot_label, sha, commit_date, generator_version}`. All line numbers are 1-based and inclusive, at the snapshot SHA.

**From Stage 3 (Model):**

```
Node   { id, parent_id|null, level: repo|module|package|file|class,
         kind: prod|test|generated, path, lang, span:{start,end}?,
         loc_code, is_test:boolean }
Edge   { id: "src->dst", src, dst, level, kind: import|call|inherit|inject|build,
         count, refs:[{file, line}] (cap 50, sorted) }
Hierarchy aggregation: edges pre-aggregated per level (module, package);
         self-edges dropped; test nodes excluded unless requested
IntendedModel { source: archunit|overview_md|maven_graph,
         rules:[{id, from_pattern, allowed_to_patterns[], ignore_list[], source_file, lines}] }
```

Artemis fills IntendedModel from the ArchUnit api/domain/dto rule. Camunda fills it from overview.md and `qa/archunit-tests`. Graylog falls back to the Maven module graph plus the plugin boundary.

**From Stage 5 (Analyze):**

```
NodeMetrics { node_id, fan_in, fan_out, transitive_dependents, pagerank,
         complexity, rel_churn_12m, commits_12m, distinct_authors_12m,
         ai_trailer_share, dup_blocks, coverage? }      (bots filtered; filter list included)
Candidate { cid, dimension, type, node_ids[], edge_ids[],
         facts:[{fid, metric, value, pctl, unit}],
         evidence:[{eid, file, lines:[s,e], graph_nodes[], graph_edges[], why}],
         reflexion?: convergence|divergence|absence, rule_id? }   (≥ 30 per repo-snapshot, ranked by S)
Drift   { node/edge id, status: added|removed|changed, delta_metrics{}, reflexion_pre, reflexion_post }
Reach   { node_id -> [dependent node_ids] } at module and file level (for ripple)
```

**From Stage 6 (LLM), per candidate in the top K (K = 30):**

```
Judgement { cid, delta_samples:[int], intent?: intended|unintended|unclear,
         concerns_mixed:[{concern, eid, lines}], explanation, suggested_fix,
         evidence_ids_cited[], verifier: pass|fail_fallback, model, prompt_version,
         cache_key, tokens_in, tokens_out, cost_usd }
ModuleSummary { module_id, one_liner (≤ 25 words), cited_files[] }
```

Stage 7 owns the rubric and the prompt text and hands them to Stage 6. Stage 6 owns the client, the cache and the spend ledger. Stage 7 emits `findings.json` (the schema in section 5) plus `robustness.json`. Stage 4 reads only Stage 3 and Stage 7 outputs and never calls the LLM at runtime.

---

## 7. Recommended standout idea

| Idea | Wow | Feasibility for 1 person in ~24h | Criteria it proves |
|---|---|---|---|
| **A. "What to fix first" ripple** — clicking a finding animates its transitive dependents outward through the graph and treemap, with a counter ("can reach 412 files in 9 modules; 3 of today's top-10 findings sit downstream") and a fix-first ROI column | High: makes "every change ripples" visible | **High**: Reach comes from Stage 5, so this is highlight logic plus a counter, about 3–4h | Actionability, Traceability, Understandability |
| **B. Drift time-slider** — scrubbing through pre → mid → HEAD recolours the shared layout, with reflexion tags and emerging hotspots | Very high, and it is the bonus | **Medium**: needs Stages 1–3 to produce 2–3 snapshots with matching IDs, plus union layouts; about 5–6h, and it depends on teammates | Bonus, Robustness |
| **C. Guided newcomer tour** — a 5-stop narrated path (main modules → main flow → top 3 findings) | Medium; DeepWiki already does narrative wikis | High (about 3h), but LLM-heavy and harder to prove grounded | Understandability |

**Recommendation: A.** It is the one idea you fully control, it reuses data you already need for B (blast radius), and it ties the score formula to something the jury sees: "B = 0.91 because this lights up." Build the bonus diff as a **simple pre/post toggle** (section 4), not a full slider. Upgrade it to B only if snapshots from Stage 1–3 arrive with matching IDs before hour 14.

Rough schedule: 0–3h, data contract agreed and mock JSON produced. 3–9h, graph, treemap and code pane working on mock data. 9–13h, Stage 7 scoring and verifier, first real run. 13–17h, ripple view and diff toggle. 17–20h, robustness runs and the evidence panel. 20–24h, polish, demo script and rehearsal.

---

## 8. How each criterion and the bonus are visibly proven in the demo

| Criterion | What the jury sees | Number on screen |
|---|---|---|
| **Actionability** | The app opens on the ranked top 10 per repo. Card #1 reads like the PaymentService example, with a suggested fix and remediation minutes | "Showing 10 of N candidates", plus the fix-first ROI column |
| **Traceability** | Click card → graph dims and zooms to the highlighted nodes and vermillion edge → click edge → reference list → code pane at lines 120–188 → GitHub permalink at the SHA. Every sentence carries clickable F/E chips | "Evidence resolved: 100%" and "verifier pass 29/30" |
| **Understandability** | A 60-second timed walk-through on an unseen repo (Graylog): L1 module graph with one-line summaries, encoding legend, ripple | Modules shown are capped at about 40, never a hairball |
| **Robustness** | Press "re-run": the cached replay is identical. Then show the table for the uncached and perturbation runs | overlap@5, RBO(0.9), Kendall τ, and "max LLM shift = 0.05" |
| **Efficiency** | A ledger panel: which fields are AI (badged), calls, tokens and € per run; D1 and D2 scores computed with zero LLM calls | e.g. "€3.5 per full run, 30 LLM calls per repo-snapshot, 0 for ranking" |
| **Bonus** | Toggle pre/post March 2025. Camunda: new edges tagged *intended — 8.8 unification (blog 2025-03-21)*. Artemis: modules 18 → 33, with divergences against its ArchUnit rule tagged *unintended*. AI overlay on HEAD, labelled "disclosed, lower bound" | Counts of convergences, divergences and absences per snapshot; new top-10 hotspots |

---

## 9. Risks and open questions for the CHECK24 mentors

**Risks (with mitigations).**

- **Camunda's scale.** About 16.6k Java files and about 170 poms can overwhelm both Stage 3 and the browser. Group at the ~25 root modules and lazy-load packages.
- **Node-ID mismatch across snapshots.** Artemis renamed its root package from `de.tum.in.www1.artemis` to `de.tum.cit.aet.artemis` in Sept 2024. A pre-2024 snapshot would need a mapping. With pre = 2025-03 this does not arise.
- **Bot and merge-commit inflation of churn.** Filter by author pattern and use `--no-merges`.
- **Graylog's commit spike** (290 in Feb 2025, 395 in Mar 2025) sits right at the boundary. Its link to the 6.2 cycle is **unverified**, so normalise churn per month.
- **Untested library assumptions.** The compatibility of cytoscape-fcose and expand-collapse with Cytoscape 3.35, the Shiki and Monaco API names, and the RBO weight figure are untested. Avoid depending on them, or check them in hour 1.
- **Hosted LLMs are non-deterministic even at temperature 0.** The cache plus the bounded delta handle this.
- **Licences.** Graylog is SSPL and Camunda mixes Apache and the Camunda License. Showing code excerpts in a demo is probably fine, but confirm it.
- **Reported vs measured figures.** The LOC figures in the notes are raw line counts, not SLOC. Run `scc` before quoting any of them.

**Questions for mentors.**

1. Is "pre = ≤ 2025-03-01, post = HEAD" an acceptable pair, or do you expect, say, post = 2025-09?
2. Should tests and the TypeScript frontends be in scope for judging, or only the Java backends?
3. Is there a provided LLM gateway or fixed model list, and does the 150 € include development usage?
4. Will judges re-run the pipeline themselves, or is the robustness table enough?
5. Do you accept *disclosed* AI trailers as the AI-risk proxy, given that detectors perform near chance?
6. For Graylog, is there any internal architecture document or plugin-API rule set we should treat as the intended architecture?
7. Must the deliverable be hosted, or is a static bundle acceptable?
8. Which matters more to you: ranking several findings at once, or fully explaining one?

---

## 10. Sources

**Visualisation tools and research.**
CodeScene hotspots: https://codescene.io/docs/guides/technical/hotspots.html · CodeScene Code Health: https://codescene.io/docs/guides/technical/code-health.html · CodeScene X-Ray: https://codescene.ta.philips.com/docs/guides/technical/xray.html · CodeScene change coupling: https://codescene.ta.philips.com/docs/guides/technical/change-coupling.html · SonarQube 2026.4 architecture: https://community.sonarsource.com/t/architecture-analysis-in-sonarqube-server-2026-4/186120 · Structure101: https://sonarsource.com/structure101 · NDepend graph: https://www.ndepend.com/docs/visual-studio-dependency-graph · Sonargraph: https://www.hello2morrow.com/products/sonargraph · CodeCharta: https://github.com/MaibornWolff/codecharta/releases · Emerge: https://github.com/glato/emerge · dependency-cruiser: https://github.com/sverweij/dependency-cruiser · Gource: https://github.com/acaudwell/Gource · CodeBoarding: https://github.com/CodeBoarding/CodeBoarding · DeepWiki: https://docs.devin.ai/work-with-devin/deepwiki · CodeSee/GitKraken: https://www.gitkraken.com/blog/gitkraken-launches-devex-platform-acquires-codesee · OpenRewrite PrintMavenAsDot: https://docs.openrewrite.org/recipes/maven/utilities/printmavenasdot · CodeCity ICSE 2011: https://www.inf.unibz.it/~rrobbes/p/ICSE2011-codecity.pdf · Telea SoftVis: https://webspace.science.uu.nl/~telea001/SoftVis/Dependencies · HEB tree-layout study: https://ceur-ws.org/Vol-1947/paper05.pdf · Mental map (GD 2012): https://rd.springer.com/chapter/10.1007/978-3-642-36763-2_42 · Animation vs small multiples: https://research.monash.edu/en/publications/animation-small-multiples-and-the-effect-of-mental-map-preservati/ · Colour (R Journal 2023): https://journal.r-project.org/articles/RJ-2023-071/

**Libraries.**
Cytoscape WebGL: https://blog.js.cytoscape.org/2025/01/13/webgl-preview/ · fcose: https://github.com/iVis-at-Bilkent/cytoscape.js-fcose · Sigma performance: https://www.sigmajs.org/how-to/technical/performance/ · React Flow performance: https://reactflow.dev/learn/advanced-use/performance · G6 v5: https://g6.antv.antgroup.com/en/manual/whats-new/feature · elkjs: https://github.com/kieler/elkjs · Library comparison: https://dev.to/timlrx/a-comparison-of-javascript-graph-network-visualisation-libraries-34a8 · npm: https://www.npmjs.com/package/cytoscape

**Ranking, metrics, AI review.**
Code Red: https://arxiv.org/abs/2203.04374 · SonarQube metrics: https://docs.sonarsource.com/sonarqube-server/user-guide/code-metrics/metrics-definition · NDepend debt: https://www.ndepend.com/docs/technical-debt · SDI: https://sdtimes.com/hello2morrow/sonarj-knows-your-java-applications-structural-debt-index · Lattix metrics: https://docs.lattix.com/lattix/userGuide/Metrics.html · SciTools visibility matrix: https://docs.scitools.com/architectures/Visibility_Matrix_Cores.html · Arcan: https://ceur-ws.org/Vol-2978/msr4sa-paper2.pdf · TD tool disagreement: https://arxiv.org/pdf/2103.04506 · Nagappan & Ball: https://microsoft.com/en-us/research/?p=151819 · Copilot code review: https://github.blog/changelog/2025-10-28-new-public-preview-features-in-copilot-code-review-ai-reviews-that-see-the-full-picture/ and https://github.blog/changelog/2026-11-17-copilot-code-review-adaptive-effort-secret-detection-and-more · CodeRabbit: https://dev.to/coderabbitai/how-coderabbits-agentic-code-validation-helps-with-code-reviews-nak and https://coderabbit.ai/blog/how-coderabbits-agentic-code-validation-helps-with-code-reviews · Qodo: https://docs.qodo.ai/code-review · Greptile: https://www.greptile.com/docs/how-greptile-works/nitpicks.md

**LLM judging, robustness, cost.**
MT-Bench: https://arxiv.org/abs/2306.05685 · G-Eval: https://arxiv.org/abs/2303.16634 · Prometheus: https://arxiv.org/abs/2310.08491 · PairS: https://arxiv.org/abs/2403.16950 · Self-consistency: https://arxiv.org/abs/2203.11171 · Non-determinism: https://arxiv.org/abs/2408.04667v5 and https://thinkingmachines.ai/blog/defeating-nondeterminism-in-llm-inference/ · RBO: https://arxiv.org/abs/2406.07121 · Claude structured outputs: https://platform.claude.com/docs/en/build-with-claude/structured-outputs · Prompt caching: https://platform.claude.com/docs/en/build-with-claude/prompt-caching · Pricing: https://claude.com/pricing, https://developers.openai.com/api/docs/pricing, https://ai.google.dev/gemini-api/docs/pricing

**Repos and drift.**
Artemis: https://github.com/ls1intum/Artemis · Artemis module-access ArchUnit test: https://github.com/ls1intum/Artemis/blob/develop/src/test/java/de/tum/cit/aet/artemis/shared/architecture/module/AbstractModuleAccessArchitectureTest.java · Artemis modular-monolith thesis: https://aet.cit.tum.de/theses/modular-monolith/ · Graylog: https://github.com/Graylog2/graylog2-server · Graylog AGENTS.md: https://github.com/Graylog2/graylog2-server/blob/master/AGENTS.md · Camunda: https://github.com/camunda/camunda · Camunda architecture overview: https://github.com/camunda/camunda/blob/main/docs/architecture/overview.md · Camunda 8.8 blog: https://camunda.com/blog/2025/03/streamlined-deployment-with-camunda-8-8/ · Reflexion models: https://www.cs.ubc.ca/~murphy/software/rmtool/rms.html · ARCADE: https://jgarcia.ics.uci.edu//wp-content/uploads/arcade_msr_2015.pdf · GitClear 2025: https://www.devclass.com/ai-ml/2025/02/20/ai-is-eroding-code-quality-states-new-in-depth-report/1626250 · DORA 2024: https://cloud.google.com/blog/products/devops-sre/announcing-the-2024-dora-report · DORA 2025: https://www.infoq.com/news/2025/09/dora-state-of-ai-in-dev-2025 · AI-code detectors: https://arxiv.org/html/2411.04299v1

**Unverified items (from the notes' gaps).** CodeScene band thresholds; the code-maat coupling formula; Sonargraph SDI weighting; Structure101's historical views; the RBO top-10 weight share at p=0.9; Shneiderman's mantra and squarified-treemap sources (not fetched); ForceAtlas2 determinism; Shiki, Monaco and deck.gl API names; whether cytoscape-fcose and expand-collapse work with the WebGL renderer; whether SonarQube's graph highlights deviation edges; the Graylog spike's link to the 6.2 cycle; the per-module licence split in Camunda; the EUR/USD rate; whether the OpenAI small-model rows are standard or batch prices; Haiku 5.5's unusually low price; per-repo LOC (raw lines, not SLOC); and Lakos, Bradley–Terry and modularity primary sources (not fetched).
