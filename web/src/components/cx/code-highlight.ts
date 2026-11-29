// Syntax colours for cited code (spec.md §10.5: Shiki, read-only). Shiki, the one light
// theme and the one grammar a file needs load on demand, so the main bundle carries none of
// them. A grammar that is unknown or fails to load leaves the text plain.
import type { HighlighterCore, ThemedToken } from "shiki/core";

const THEME = "github-light";

let highlighter: Promise<HighlighterCore> | null = null;

function getHighlighter(): Promise<HighlighterCore> {
  highlighter ??= (async () => {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }, theme] = await Promise.all(
      [
        import("shiki/core"),
        import("shiki/engine/javascript"),
        import("shiki/themes/github-light.mjs"),
      ],
    );
    return createHighlighterCore({
      themes: [theme.default],
      langs: [],
      engine: createJavaScriptRegexEngine(),
    });
  })();
  highlighter.catch(() => {
    highlighter = null;
  });
  return highlighter;
}

const cache = new Map<string, Promise<ThemedToken[][] | null>>();

/**
 * Token lines for `lines` (1-based, inclusive) of `text`, or null to show plain text. A few
 * lines before the range are read too, so a comment or string that starts above it is
 * coloured correctly; only the range's own lines are returned.
 */
export function tokenizeRange(
  key: string,
  text: string,
  language: string | null,
  from: number,
  to: number,
): Promise<ThemedToken[][] | null> {
  const id = `${key}:${from}-${to}`;
  const hit = cache.get(id);
  if (hit) return hit;
  const run = (async () => {
    if (!language) return null;
    const { bundledLanguages, bundledLanguagesAlias } = await import("shiki/langs");
    const lang = language.toLowerCase();
    const loader =
      bundledLanguages[lang as keyof typeof bundledLanguages] ??
      bundledLanguagesAlias[lang as keyof typeof bundledLanguagesAlias];
    if (!loader) return null;
    const core = await getHighlighter();
    if (!core.getLoadedLanguages().includes(lang)) await core.loadLanguage(loader);
    const all = splitLines(text);
    const lead = Math.max(1, from - LEAD);
    const slice = all.slice(lead - 1, to).join("\n");
    const tokens = core.codeToTokens(slice, { lang, theme: THEME }).tokens;
    return tokens.slice(from - lead, from - lead + (to - from + 1));
  })();
  cache.set(id, run);
  run.catch(() => cache.delete(id));
  return run;
}

/** Lines read before a range only to set up the grammar's state. */
const LEAD = 60;

export function splitLines(text: string): string[] {
  const lines = text.split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Inline style of one token. Shiki packs font styles into bits: 1 italic, 2 bold. */
export function tokenStyle(token: ThemedToken): { color?: string; fontStyle?: string; fontWeight?: number } {
  const style: { color?: string; fontStyle?: string; fontWeight?: number } = { color: token.color };
  const font = token.fontStyle ?? 0;
  if (font & 1) style.fontStyle = "italic";
  if (font & 2) style.fontWeight = 600;
  return style;
}
