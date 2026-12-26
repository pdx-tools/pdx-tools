import { useState, useEffect } from "react";
import QuestionMarkCircleIcon from "@heroicons/react/24/outline/QuestionMarkCircleIcon";
import { cx } from "class-variance-authority";
import { Popover } from "@/components/Popover";
import { focusRing } from "@/components/game/focusRing";
import { sectionLabel } from "@/components/game/SectionTitle";
import { Kbd } from "@/components/game/Kbd";

interface Shortcut {
  action: string;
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
    ],
  },
  {
    label: "Selection",
    shortcuts: [
      { action: "Select entity", keys: ["Click"] },
      { action: "Add to selection", keys: ["Shift", "+", "Click"] },
      { action: "Add to selection", keys: ["⌘", "+", "Click"], macOnly: true },
      { action: "Remove from selection", keys: ["Alt", "+", "Click"] },
      { action: "Add or remove by touch", keys: ["Hold"] },
      { action: "Focus location in selected entity", keys: ["Click"] },
      { action: "Clear focused location", keys: ["Click"] },
      { action: "Replace selection", keys: ["Click"] },
      { action: "Clear focus or selection", keys: ["Empty", "+", "Click"] },
      { action: "Clear focus, then reset selection", keys: ["Esc"] },
    ],
  },
  {
    label: "Box select",
    shortcuts: [
      { action: "Select area", keys: ["Shift", "+", "Drag"] },
      { action: "Select area", keys: ["⌘", "+", "Drag"], macOnly: true },
      { action: "Remove area", keys: ["Alt", "+", "Drag"] },
      { action: "Location box-select (replace)", keys: ["Ctrl", "+", "Drag"] },
      { action: "Location box-select (add)", keys: ["Ctrl", "+", "Shift", "+", "Drag"] },
      { action: "Location box-select (remove)", keys: ["Ctrl", "+", "Alt", "+", "Drag"] },
    ],
  },
  {
    label: "Timeline",
    shortcuts: [
      { action: "Play or pause", keys: ["Space"] },
      { action: "Step a day", keys: ["←", "→"] },
      { action: "Step a month", keys: ["Shift", "+", "←", "→"] },
      { action: "Step a year", keys: ["Ctrl", "+", "←", "→"] },
      { action: "Campaign start or save date", keys: ["Home", "End"] },
      { action: "Previous or next save of the campaign", keys: ["[", "]"] },
    ],
  },
  {
    label: "Tools",
    shortcuts: [
      { action: "Search", keys: ["/"] },
      { action: "Show or hide names", keys: ["N"] },
      { action: "Toggle shortcuts", keys: ["?"] },
    ],
  },
];

export function Eu5ShortcutPanel() {
  const [open, setOpen] = useState(false);
  // The list renders only when open, so it does not render on the server.
  const isMac = open && navigator.userAgent.includes("Mac");

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === "?" &&
        !(document.activeElement instanceof HTMLInputElement) &&
        !(document.activeElement instanceof HTMLTextAreaElement)
      ) {
        e.preventDefault();
        setOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={cx(
            "pointer-events-auto flex h-7 w-7 shrink-0 items-center justify-center rounded-control text-game-ink-500 transition-colors hover:bg-game-panel-hover hover:text-game-ink-100",
            focusRing,
          )}
          aria-label="Keyboard shortcuts"
        >
          <QuestionMarkCircleIcon className="h-4 w-4" />
        </button>
      </Popover.Trigger>
      <Popover.Content
        side="bottom"
        align="center"
        sideOffset={16}
        collisionPadding={16}
        className="flex max-h-(--radix-popover-content-available-height) w-104 max-w-[calc(100vw-2rem)] flex-col rounded-panel border border-game-line-strong bg-game-panel/95 p-0 font-game-ui shadow-2xl backdrop-blur-xl lg:w-216"
      >
        {/* Two columns on a wide screen; a scroll where the screen is short. */}
        <div className="min-h-0 overflow-y-auto scheme-dark">
          <div className="gap-x-8 px-5 pt-4 pb-1 lg:columns-2">
            {SHORTCUT_GROUPS.map((group) => (
              <div key={group.label} className="mb-4 break-inside-avoid">
                <div className={cx("mb-2 pl-0.5", sectionLabel)}>{group.label}</div>
                {group.shortcuts
                  .filter((shortcut) => isMac || !shortcut.macOnly)
                  .map((shortcut, i) => (
                    <div key={i} className="flex items-center justify-between gap-3 py-[5px]">
                      <span className="text-[13px] text-game-ink-300">{shortcut.action}</span>
                      <span className="flex shrink-0 items-center gap-1">
                        {shortcut.keys.map((key, j) =>
                          key === "+" ? (
                            <span key={j} className="text-[12px] text-game-ink-500">
                              +
                            </span>
                          ) : (
                            <Kbd key={j} className="h-[22px] min-w-[22px] px-1.5">
                              {key}
                            </Kbd>
                          ),
                        )}
                      </span>
                    </div>
                  ))}
              </div>
            ))}
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-center gap-1 border-t border-game-line py-2.5">
          <Kbd>?</Kbd>
          <span className="text-[12px] text-game-ink-500">to dismiss</span>
        </div>
      </Popover.Content>
    </Popover>
  );
}
