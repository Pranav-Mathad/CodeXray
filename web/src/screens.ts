// The screens of spec.md §10.2, in order, plus the report of §11.4. The path is part of
// every permanent link, so renaming one breaks links people have already shared.
import type { ComponentType } from "react";
import type { Bundle } from "./data/bundle";
import { BeforeAfter } from "./screens/BeforeAfter";
import { CloseUp } from "./screens/CloseUp";
import { CodePane } from "./screens/CodePane";
import { Decisions } from "./screens/Decisions";
import { Grid } from "./screens/Grid";
import { Report } from "./screens/Report";
import { SizeMap } from "./screens/SizeMap";

export interface ScreenInfo {
  path: string;
  label: string;
  spec: string;
  shows: string;
  /** Every screen takes the whole bundle and nothing else; the rest is in the address. */
  component: ComponentType<{ bundle: Bundle }>;
}

// The screen files import `screenInfo` from here and this file imports them, so a screen
// may read SCREENS only while rendering, never when its module loads.
export const SCREENS: ScreenInfo[] = [
  {
    path: "decisions",
    label: "Decisions",
    spec: "§10.2 screen 1",
    shows:
      "Each decision with its source, status and exception count; below it, the ranked exceptions to fix first.",
    component: Decisions,
  },
  {
    path: "grid",
    label: "Structure grid",
    spec: "§10.2 screen 2",
    shows:
      "Modules down the side and across the top, ordered so normal dependencies fall on one side. Cells against the grain stand out. Clicking a cell lists the links behind it.",
    component: Grid,
  },
  {
    path: "close-up",
    label: "Close-up",
    spec: "§10.2 screen 3",
    shows: "Boxes and arrows for only the modules in one finding.",
    component: CloseUp,
  },
  {
    path: "code",
    label: "Code",
    spec: "§10.2 screen 4",
    shows:
      "The file with the evidence lines highlighted, fact chips, and links to the host and to the editor.",
    component: CodePane,
  },
  {
    path: "before-after",
    label: "Before and after",
    spec: "§10.2 screen 5",
    shows: "A switch on the same layout; each change labelled planned or unplanned.",
    component: BeforeAfter,
  },
  {
    path: "size",
    label: "Size map and table",
    spec: "§10.2 screen 6",
    shows: "Where the code mass is, where post-March-2025 code landed, and sortable numbers.",
    component: SizeMap,
  },
  {
    path: "report",
    label: "Report",
    spec: "§11.4",
    shows:
      "The project yardsticks and ranking weights, the batch simulation, what was read and what was not, the stability table and the AI usage ledger.",
    component: Report,
  },
];

/** The entry for one screen path. Call it while rendering, not at module load. */
export function screenInfo(path: string): ScreenInfo {
  const screen = SCREENS.find((candidate) => candidate.path === path);
  if (!screen) throw new Error(`No screen has the path "${path}"`);
  return screen;
}
