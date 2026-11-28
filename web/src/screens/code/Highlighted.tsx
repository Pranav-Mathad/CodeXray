// Read-only code with line numbers (spec.md §10.5: Shiki). Shiki and the one grammar a
// file needs load on demand, so the main bundle does not carry them.
import { type CSSProperties, useEffect, useRef, useState } from "react";
import type { HighlighterCore, ThemedToken, ThemeRegistration } from "shiki/core";

export interface LineMark {
  /** "against": code that goes against a decision (vermilion); "evidence": other cited lines. */
  kind: "against" | "evidence";
  /** Shown at the end of the first line of the range, such as "offending import". */
  role?: string;
  /** The range the address points at, scrolled into view. */
  focus?: boolean;
}

interface Props {
  text: string;
  language: string | null;
  marks: Map<number, LineMark>;
}

// The page's own palette: ink keywords, blue types, green strings, grey comments.
const THEME: ThemeRegistration = {
  name: "codexray",
  type: "light",
  colors: { "editor.foreground": "#1f2328", "editor.background": "#ffffff" },
  settings: [
    { settings: { foreground: "#1f2328", background: "#ffffff" } },
    {
      scope: ["comment", "punctuation.definition.comment"],
      settings: { foreground: "#6e7781", fontStyle: "italic" },
    },
    {
      scope: ["keyword", "storage", "storage.type", "storage.modifier", "keyword.control"],
      settings: { foreground: "#000000", fontStyle: "bold" },
    },
    {
      scope: ["string", "string.quoted", "punctuation.definition.string"],
      settings: { foreground: "#00664b" },
    },
    {
      scope: [
        "entity.name.type",
        "entity.name.class",
        "support.type",
        "support.class",
        "entity.other.inherited-class",
      ],
      settings: { foreground: "#005a8c" },
    },
    { scope: ["constant.numeric", "constant.language"], settings: { foreground: "#005a8c" } },
    {
      scope: ["meta.annotation", "storage.type.annotation", "entity.name.tag"],
      settings: { foreground: "#5b636d" },
    },
    {
      scope: ["markup.heading", "entity.name.section", "markup.bold"],
      settings: { foreground: "#000000", fontStyle: "bold" },
    },
    { scope: ["markup.italic"], settings: { fontStyle: "italic" } },
    { scope: ["markup.inline.raw", "markup.fenced_code"], settings: { foreground: "#005a8c" } },
  ],
};

let highlighter: Promise<HighlighterCore> | null = null;

async function getHighlighter(): Promise<HighlighterCore> {
  highlighter ??= (async () => {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([
      import("shiki/core"),
      import("shiki/engine/javascript"),
    ]);
    return createHighlighterCore({
      themes: [THEME],
      langs: [],
      engine: createJavaScriptRegexEngine(),
    });
  })();
  return highlighter;
}

/** Token lines for a known language, or null to show plain text. */
async function tokenize(text: string, language: string | null): Promise<ThemedToken[][] | null> {
  if (!language) return null;
  const { bundledLanguages, bundledLanguagesAlias } = await import("shiki/langs");
  const id = language.toLowerCase();
  const loader =
    bundledLanguages[id as keyof typeof bundledLanguages] ??
    bundledLanguagesAlias[id as keyof typeof bundledLanguagesAlias];
  if (!loader) return null;
  const core = await getHighlighter();
  if (!core.getLoadedLanguages().includes(id)) await core.loadLanguage(loader);
  return core.codeToTokens(text, { lang: id, theme: "codexray" }).tokens;
}

function splitLines(text: string): string[] {
  const lines = text.split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

// Shiki packs font styles into bits: 1 italic, 2 bold, 4 underline.
function tokenStyle(token: ThemedToken): CSSProperties {
  const style: CSSProperties = { color: token.color };
  const font = token.fontStyle ?? 0;
  if (font & 1) style.fontStyle = "italic";
  if (font & 2) style.fontWeight = 600;
  return style;
}

export function Highlighted({ text, language, marks }: Props) {
  const [tokens, setTokens] = useState<ThemedToken[][] | null>(null);
  const [ready, setReady] = useState(false);
  const focusRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let current = true;
    setReady(false);
    setTokens(null);
    tokenize(text, language).then(
      (lines) => {
        if (!current) return;
        setTokens(lines);
        setReady(true);
      },
      // A grammar that fails to load is not an error for the reader: show plain text.
      () => current && setReady(true),
    );
    return () => {
      current = false;
    };
  }, [text, language]);

  // Bring the cited range into view once the lines are on screen.
  useEffect(() => {
    if (ready) focusRef.current?.scrollIntoView?.({ block: "center" });
  }, [ready, marks]);

  const plain = splitLines(text);
  const count = tokens ? tokens.length : plain.length;
  const digits = String(count).length;
  let focusAssigned = false;

  return (
    <div
      className="code-view"
      style={{ "--gutter": `${digits + 2}ch` } as CSSProperties}
      aria-busy={!ready}
    >
      <div className="code-view__lines" role="table" aria-label="Source lines">
        {Array.from({ length: count }, (_, i) => {
          const number = i + 1;
          const mark = marks.get(number);
          const isFocus = Boolean(mark?.focus) && !focusAssigned;
          if (isFocus) focusAssigned = true;
          const lineTokens = tokens?.[i];
          return (
            <div
              key={number}
              ref={isFocus ? focusRef : undefined}
              className={`code-line${mark ? ` code-line--${mark.kind}` : ""}${mark?.focus ? " is-focus" : ""}`}
              role="row"
            >
              <span className="code-line__no" role="rowheader">
                {number}
              </span>
              <span className="code-line__text" role="cell">
                {lineTokens
                  ? lineTokens.map((token, j) => (
                      <span key={j} style={tokenStyle(token)}>
                        {token.content}
                      </span>
                    ))
                  : plain[i] || " "}
              </span>
              {mark?.role && <span className="code-line__role">{mark.role}</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
