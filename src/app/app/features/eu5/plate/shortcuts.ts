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
    label: "Selection",
    shortcuts: [
      { action: "Select, then a location in it", keys: ["Click"] },
      { action: "Add to selection", modifiers: ["Shift"], keys: ["Click"] },
      { action: "Add to selection", modifiers: ["⌘"], keys: ["Click"], macOnly: true },
      { action: "Remove from selection", modifiers: ["Alt"], keys: ["Click"] },
      { action: "Add or remove by touch", keys: ["Hold"] },
      { action: "Clear, on empty map", keys: ["Click"] },
      { action: "Undo, then go up a page, then collapse the inset", keys: ["Esc"] },
      { action: "Undo", modifiers: ["Ctrl"], keys: ["Z"] },
    ],
  },
  {
    label: "Box select",
    shortcuts: [
      { action: "Select area", modifiers: ["Shift"], keys: ["Drag"] },
      { action: "Select area", modifiers: ["⌘"], keys: ["Drag"], macOnly: true },
      { action: "Remove area", modifiers: ["Alt"], keys: ["Drag"] },
      { action: "By location, also with Shift or Alt", modifiers: ["Ctrl"], keys: ["Drag"] },
    ],
  },
  {
    label: "Timeline",
    shortcuts: [
      { action: "Play or pause", keys: ["Space"] },
      { action: "Step a day", keys: ["←", "→"] },
      { action: "Step a month", modifiers: ["Shift"], keys: ["←", "→"] },
      { action: "Step a year", modifiers: ["Ctrl"], keys: ["←", "→"] },
      { action: "Campaign start or save date", keys: ["Home", "End"] },
      { action: "Previous or next save of the campaign", keys: ["[", "]"] },
    ],
  },
  {
    label: "Tools",
    shortcuts: [
      { action: "Search", keys: ["/"] },
      { action: "Map modes", keys: ["M"] },
      { action: "Show or hide names", keys: ["N"] },
    ],
  },
];
