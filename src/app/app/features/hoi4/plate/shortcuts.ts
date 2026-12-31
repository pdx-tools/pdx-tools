import type { ShortcutGroup } from "@/components/atlas/ShortcutPanel";

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    label: "Navigation",
    shortcuts: [
      { action: "Pan", keys: ["Drag", "W", "A", "S", "D"] },
      { action: "Zoom", keys: ["Scroll", "−", "+"] },
      { action: "Zoom to selection", keys: ["F"] },
      { action: "Whole map", keys: ["0"] },
    ],
  },
  {
    label: "Pages",
    shortcuts: [
      { action: "Up a page", keys: ["Esc"] },
      { action: "Undo", modifiers: ["Ctrl"], keys: ["Z"] },
      { action: "Previous or next save", keys: ["[", "]"] },
    ],
  },
  {
    label: "Tools",
    shortcuts: [
      { action: "Search", keys: ["/"] },
      { action: "Map modes", keys: ["M"] },
      { action: "Names", keys: ["N"] },
      { action: "Inner borders", keys: ["B"] },
    ],
  },
];
