# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

React, Vite and TypeScript, shipped as a static bundle with one prepared data bundle per repository. d3 on Canvas draws the structure grid and size map, Cytoscape.js with elkjs positions draws the close-up, and Shiki renders the read-only code pane. Decided in spec.md §10.5.

## Users

CodeXray has two audiences, and the CTO sees it first.

- **The CTO** opens the app on the Decisions screen. They need a verdict for each architecture decision (holding, mostly holding, spreading, slipping, broken), how it trends over time, and an honest statement of what the tool could and could not see.
- **The development team** drills into a short ranked list of exceptions to fix first. Each one links to the exact lines, explains why it matters, and proposes a fix that has been tried on the map.

For hackaTUM 2026 the CHECK24 judges see it in two ways: a live demo on a projector, and their own clicking through it on laptops afterwards from the Devpost link.

## Product Purpose

CodeXray reads a large codebase and answers one question: are the architecture decisions of this project being kept, and where are they not? AI will write most code in the coming years and people will no longer review every line, but they still own the architecture. CodeXray guards it. Success means the team and the CTO gain confidence they can trust in the code and its quality.

## Positioning

CodeXray leads with architecture decisions, not warnings. It finds decisions in decision documents, architecture tests, import bans and agent rule files, and in consistent habits visible in the code. Ordinary code then checks whether each decision holds, and every claim traces back to a commit, file and line. The AI does three narrow jobs on top of those facts and never ranks anything. Each decision is tracked across 14 dates, which shows drift before and after March 2025, and each change is labelled planned or unplanned.

## Operating Context

- Analysed repositories: ls1intum/Artemis (Java, TypeScript), shopware/shopware (PHP, JS/TS), Graylog2/graylog2-server (Java, TypeScript), each pinned to one commit.
- The app needs no server during the demo and never calls an AI model while running.
- It is judged on five criteria: actionability, traceability, understandability, robustness and efficiency. The before/after-March-2025 comparison is the bonus.
- Screens: Decisions (the opening screen), Structure grid, Close-up, Code pane, Before and after, Size map and table (spec.md §10.2).

## Capabilities and Constraints

- Language independent. No language or project names appear in the engine. CHECK24's own code is mostly PHP and Java.
- One click goes from a finding to its map cell to the code lines. The address bar encodes the current view, so every finding has a permanent link.
- "Try the fix" and "Try all cheap-loop fixes" redraw the grid from a simulated fix.
- Every AI-written sentence carries an "AI" badge, and everything else is marked as computed. A legend appears on every view.
- Layouts are computed at build time and stored as positions, so the picture is the same on every run. Before and after share one layout and only the colours change.
- Out of scope: security scanning, style linting, test coverage, and rankings of individual developers.

## Brand Commitments

- The name is CodeXray. The logo is a broken X mark beside the CodeXray wordmark, in black, and its files are in `web/public/brand/`.
- Voice: calm, factual and evidence-first. State limits openly, report what is healthy as well as what is wrong, and never blame individuals.
- Never guess AI authorship. Code without an explicit AI marker is labelled "no AI signal", never "written by a human".

## Evidence on Hand

- spec.md: product specification and decision log.
- docs/research/: "Stage 1 repository history strategy.md", "Stages 5 and 6 analysis and LLM judge.md", research-stage4-7.md, and the two starter kits under kits/: design research.
- docs/sponsor/: CHECK24_hackaTUM.pdf (sponsor deck) and "Additional Hints for judging.txt" (judging hints).
- probes/: measurement scripts run against the real repositories.
- None of this exists yet: real findings output, screenshots, testimonials or users. Future work must not make them up.

## Product Principles

1. Facts before AI. Detection, counting and ranking are deterministic, and AI only reads and writes prose.
2. No fact without evidence. Every claim is one click from the commit, file and lines behind it.
3. Lead with decisions, not warnings. Show a few ranked exceptions, never 500 alerts.
4. State the limits. Show coverage, skipped inputs and linking accuracy, and report healthy results as results.
5. Same input, same output. Rankings and layouts stay the same from run to run.

## Accessibility & Inclusion

- Colour-blind-safe palettes: cividis for scores and Okabe-Ito for categories (spec.md §10.5).
- It must read clearly on a projector at a distance and in washed-out contrast, as well as on judges' laptops.
