import { Fragment, useRef } from "react";
import type React from "react";
import { cx } from "class-variance-authority";
import { Popover } from "@/components/Popover";
import { menuPanel } from "@/components/atlas/Menu";
import { Kbd } from "@/components/game/Kbd";

interface Shortcut {
  action: string;
  /** Held with each of `keys`, joined to it with "+". */
  modifiers?: string[];
  /** The keys, any one of which does the action. */
  keys: string[];
  /** Show only on macOS, where Cmd-click adds to a selection. */
  macOnly?: boolean;
}

interface ShortcutGroup {
  label: string;
  shortcuts: Shortcut[];
}

const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    label: "Navigation",
    shortcuts: [
      { action: "Pan", keys: ["Drag"] },
      { action: "Pan", keys: ["W", "A", "S", "D"] },
      { action: "Zoom", keys: ["Scroll"] },
      { action: "Zoom out or in", keys: ["−", "+"] },
      { action: "Frame the selection", keys: ["F"] },
      { action: "Whole map", keys: ["0"] },
    ],
  },
  {
    label: "Selection",
    shortcuts: [
      { action: "Select entity", keys: ["Click"] },
      { action: "Add to selection", modifiers: ["Shift"], keys: ["Click"] },
      { action: "Add to selection", modifiers: ["⌘"], keys: ["Click"], macOnly: true },
      { action: "Remove from selection", modifiers: ["Alt"], keys: ["Click"] },
      { action: "Add or remove by touch", keys: ["Hold"] },
      { action: "Focus location in selected entity", keys: ["Click"] },
      { action: "Clear focused location", keys: ["Click"] },
      { action: "Replace selection", keys: ["Click"] },
      { action: "Clear focus or selection", modifiers: ["Empty"], keys: ["Click"] },
      { action: "Step back, or collapse the inset", keys: ["Esc"] },
    ],
  },
  {
    label: "Box select",
    shortcuts: [
      { action: "Select area", modifiers: ["Shift"], keys: ["Drag"] },
      { action: "Select area", modifiers: ["⌘"], keys: ["Drag"], macOnly: true },
      { action: "Remove area", modifiers: ["Alt"], keys: ["Drag"] },
      { action: "Location box-select (replace)", modifiers: ["Ctrl"], keys: ["Drag"] },
      { action: "Location box-select (add)", modifiers: ["Ctrl", "Shift"], keys: ["Drag"] },
      { action: "Location box-select (remove)", modifiers: ["Ctrl", "Alt"], keys: ["Drag"] },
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
      { action: "Toggle shortcuts", keys: ["?"] },
    ],
  },
];

/** The keys and gestures, under the save menu's button. */
export function Eu5ShortcutPanel({
  open,
  onOpenChange,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus: React.RefObject<HTMLButtonElement | null>;
}) {
  // The list renders only when open, so it does not render on the server.
  const isMac = open && navigator.userAgent.includes("Mac");
  // A press elsewhere closes the panel, and keeps the focus it took.
  const pressedOutside = useRef(false);

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Popover.Anchor className="pointer-events-none absolute inset-0" />
      <Popover.Content
        side="bottom"
        align="start"
        sideOffset={6}
        aria-label="Keyboard shortcuts"
        onInteractOutside={() => (pressedOutside.current = true)}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!pressedOutside.current) returnFocus.current?.focus();
          pressedOutside.current = false;
        }}
        collisionPadding={8}
        className={cx(
          menuPanel,
          "max-h-(--radix-popover-content-available-height) w-104 max-w-[calc(100vw-16px)] overflow-y-auto",
        )}
      >
        <div className="px-5 pt-4 pb-5">
          {SHORTCUT_GROUPS.map((group, groupIdx) => (
            <div key={group.label}>
              {groupIdx > 0 && <div className="my-3 h-px bg-rule" />}
              <div className="mb-1 pl-0.5 text-xs font-semibold text-ink-2">{group.label}</div>
              {group.shortcuts
                .filter((shortcut) => isMac || !shortcut.macOnly)
                .map((shortcut, i) => (
                  <div key={i} className="flex items-center justify-between gap-3 py-[5px]">
                    <span className="text-[13px] text-ink">{shortcut.action}</span>
                    <span className="flex shrink-0 items-center gap-1">
                      {shortcut.modifiers?.map((key) => (
                        <Fragment key={key}>
                          <ShortcutKey>{key}</ShortcutKey>
                          <span className="text-xs text-ink-2">+</span>
                        </Fragment>
                      ))}
                      {shortcut.keys.map((key) => (
                        <ShortcutKey key={key}>{key}</ShortcutKey>
                      ))}
                    </span>
                  </div>
                ))}
            </div>
          ))}
        </div>

        <div className="flex items-center justify-center gap-1 border-t border-rule py-2.5">
          <Kbd>?</Kbd>
          <span className="text-xs text-ink-2">to dismiss</span>
        </div>
      </Popover.Content>
    </Popover>
  );
}

function ShortcutKey({ children }: { children: string }) {
  return <Kbd className="h-[22px] min-w-[22px] px-1.5">{children}</Kbd>;
}
