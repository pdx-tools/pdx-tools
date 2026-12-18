import { Fragment, useEffect, useRef, useState } from "react";
import QuestionMarkCircleIcon from "@heroicons/react/24/outline/QuestionMarkCircleIcon";
import { cx } from "class-variance-authority";
import { Popover } from "@/components/Popover";
import { focusRing } from "@/components/game/focusRing";
import { Kbd } from "@/components/game/Kbd";
import { isPlateKey } from "@/components/atlas/plateKey";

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

export function Eu5ShortcutPanel() {
  const [open, setOpen] = useState(false);
  // The list renders only when open, so it does not render on the server.
  const isMac = open && navigator.userAgent.includes("Mac");

  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "?" && isPlateKey(e, triggerRef.current)) {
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
          ref={triggerRef}
          type="button"
          className={cx(
            "flex h-7 w-7 shrink-0 items-center justify-center text-ink-2 hover:bg-hover hover:text-ink",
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
        sideOffset={6}
        collisionPadding={8}
        className="max-h-(--radix-popover-content-available-height) w-104 max-w-[calc(100vw-16px)] overflow-y-auto border-[1.5px] border-ink bg-paper-2 p-0 font-game-ui"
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
