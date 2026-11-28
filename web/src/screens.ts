// The screens of spec.md §10.2, in order. The path is part of every permanent link, so
// renaming one breaks links people have already shared.
export interface ScreenInfo {
  path: string;
  label: string;
  spec: string;
  shows: string;
}

export const SCREENS: ScreenInfo[] = [
  {
    path: "decisions",
    label: "Decisions",
    spec: "§10.2 screen 1",
    shows:
      "Each decision with its source, status and exception count; below it, the ranked exceptions to fix first.",
  },
  {
    path: "grid",
    label: "Structure grid",
    spec: "§10.2 screen 2",
    shows:
      "Modules down the side and across the top, ordered so normal dependencies fall on one side. Cells against the grain stand out. Clicking a cell lists the links behind it.",
  },
  {
    path: "close-up",
    label: "Close-up",
    spec: "§10.2 screen 3",
    shows: "Boxes and arrows for only the modules in one finding.",
  },
  {
    path: "code",
    label: "Code",
    spec: "§10.2 screen 4",
    shows:
      "The file with the evidence lines highlighted, fact chips, and links to the host and to the editor.",
  },
  {
    path: "before-after",
    label: "Before and after",
    spec: "§10.2 screen 5",
    shows: "A switch on the same layout; each change labelled planned or unplanned.",
  },
  {
    path: "size",
    label: "Size map and table",
    spec: "§10.2 screen 6",
    shows: "Where the code mass is, where post-March-2025 code landed, and sortable numbers.",
  },
];
