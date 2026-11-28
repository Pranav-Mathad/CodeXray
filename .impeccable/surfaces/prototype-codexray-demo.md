---
version: 1
slug: "prototype-codexray-demo"
primary_target: "prototype/codexray-demo"
related_targets: []
---

# CodeXray demo prototype

Scope: one interactive prototype covering the seven demo screens, desktop 1440. Mode: Operate.

Audience: CHECK24 case partners reviewing the demo flow, then the team building it in React. Task: follow one exception from the decision it breaks to the grid cell to the line of code, then try its fix. Constraints: Artemis only, sample data wherever spec.md has no measurement, labelled on screen.

## Direction contract

THESIS: The accent colour means exactly one thing, code that goes against a decision. It refuses the dashboard of KPI cards with a brand-coloured primary button.

OWN-WORLD: White ground, cool grey shell, black ink for headlines, buttons and selection. Vermilion #D55E00 only on exceptions. Okabe-Ito status colours, each with its own glyph shape. cividis for scores. Hanken Grotesk throughout, JetBrains Mono for code, paths and hashes. Hairlines and whitespace, no cards.

STORY: The visitor reads a verdict sentence, sees which decisions hold, opens the top exception, lands on its cell and its line, and watches the fix remove it.

FIRST VIEWPORT: Top bar with repository, pinned commit and five tabs. Below it, left eight columns, the verdict set as a 44px sentence; right four columns, four yardsticks as a plain list. The decisions table starts directly underneath. The primary action is the first row of the fix-first list.

FORM: Product shell with a structure grid as the signature move. seed: none (pinned). "Swiss Editorial: strict alignment, clear typographic hierarchy, disciplined grid, generous whitespace, and a restrained color palette (neutral base + one intentional accent color)"; "Apple: crisp product focus"; "Stripe: polished micro-details"; opening screen pinned by spec.md §10.2, "Decisions (opening)".

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
