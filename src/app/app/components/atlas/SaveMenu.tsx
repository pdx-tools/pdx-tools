import { useRef, useState } from "react";
import type React from "react";
import { cx } from "class-variance-authority";
import { Link } from "react-router";
import HomeIcon from "@heroicons/react/24/outline/HomeIcon";
import { Kbd } from "@/components/game/Kbd";
import { Popover } from "@/components/Popover";
import { focusRing } from "@/components/game/focusRing";
import { menuGroupLabel, menuPanel, menuRow } from "./Menu";
import { ShortcutPanel } from "./ShortcutPanel";
import type { ShortcutGroup } from "./ShortcutPanel";
import { ThemeSwitch } from "./ThemeSwitch";
import { usePlateKey } from "./plateKey";
import { usePlateLayout } from "./plateLayout";

/**
 * The save menu: the sheet's title names what is open, and opens what is
 * done to it now and then: `children`, then the theme, the keys and the way
 * home. The content unmounts when it closes, so a caller keeps the state of a
 * running action outside it.
 */
export function SaveMenu({
  label,
  shortcuts,
  onLeave,
  children,
}: {
  /** The playthrough, as the button reads. */
  label: string;
  /** The keys and gestures that `?` shows */
  shortcuts: readonly ShortcutGroup[];
  /** The way home closes the save. */
  onLeave: () => void;
  children: React.ReactNode;
}) {
  const phone = usePlateLayout() === "phone";
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [isShowingKeys, setShowingKeys] = useState(false);
  // The shortcuts take the menu's place once it has closed, so that its focus
  // does not come back over them.
  const toShortcuts = useRef(false);

  usePlateKey(button, (event) => {
    if (event.key !== "?") return;
    event.preventDefault();
    setShowingKeys((shown) => !shown);
  });

  return (
    <div className="relative flex min-w-0">
      <SaveMenuButton
        label={label}
        button={button}
        open={open}
        onOpenChange={setOpen}
        onCloseAutoFocus={(event) => {
          if (!toShortcuts.current) return;
          toShortcuts.current = false;
          event.preventDefault();
          setShowingKeys(true);
        }}
      >
        {children}
        <MenuRule />
        <div className="flex items-center justify-between px-3 py-1">
          <span className="text-sm">Theme</span>
          <ThemeSwitch />
        </div>
        {/* A phone has no keys. */}
        {!phone && (
          <MenuAction
            meta={<Kbd>?</Kbd>}
            onClick={() => {
              toShortcuts.current = true;
              setOpen(false);
            }}
          >
            Keyboard shortcuts
          </MenuAction>
        )}
        {/* Leaving closes the save for good, so it is no neighbor of the menu button. */}
        <MenuRule />
        <Link to="/" onClick={onLeave} className={menuRowLink}>
          <span className="flex items-center gap-2">
            <HomeIcon className="size-4" />
            Return to home
          </span>
        </Link>
      </SaveMenuButton>
      <ShortcutPanel
        groups={shortcuts}
        open={isShowingKeys}
        onOpenChange={setShowingKeys}
        returnFocus={button}
      />
    </div>
  );
}

/** The button's bars tell it from the lens beside it, whose chevron offers a value. */
function SaveMenuButton({
  label,
  button,
  open,
  onOpenChange,
  onCloseAutoFocus,
  children,
}: {
  /** The playthrough, as the button reads. */
  label: string;
  button: React.RefObject<HTMLButtonElement | null>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The menu has closed, and is about to hand focus to its button. */
  onCloseAutoFocus?: (event: Event) => void;
  children: React.ReactNode;
}) {
  const name = useRef<HTMLSpanElement>(null);
  // A name cut short in the line is whole in the menu.
  const [cut, setCut] = useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        const el = name.current;
        if (next && el) setCut(el.scrollWidth > el.clientWidth);
        onOpenChange(next);
      }}
    >
      <Popover.Trigger asChild>
        <button
          ref={button}
          type="button"
          aria-label={`${label}, save menu`}
          className={cx(
            // The fill under the pointer starts at the plate's outer rule.
            "-ml-[5px] inline-flex h-8 min-w-0 items-center gap-2 px-[5px] text-ink",
            "hover:bg-hover active:bg-press aria-expanded:bg-hover pointer-coarse:h-11",
            focusRing,
          )}
        >
          <svg
            viewBox="0 0 16 16"
            className="size-4 shrink-0"
            stroke="currentColor"
            strokeWidth="1.6"
            aria-hidden
          >
            <path d="M2 4h12M2 8h12M2 12h12" />
          </svg>
          <span
            ref={name}
            className="truncate text-xl leading-7 font-semibold @max-[840px]/top:text-base"
          >
            {label}
          </span>
        </button>
      </Popover.Trigger>
      <Popover.Content
        side="bottom"
        align="start"
        sideOffset={6}
        collisionPadding={8}
        onCloseAutoFocus={onCloseAutoFocus}
        aria-label={`${label}, save menu`}
        className={cx(menuPanel, "w-72 max-w-[calc(100vw-16px)]")}
      >
        <div className="max-h-[calc(var(--radix-popover-content-available-height)-8px)] overflow-y-auto py-3">
          {cut && <p className="px-3 pt-1 pb-2 text-sm font-semibold break-words">{label}</p>}
          {children}
        </div>
      </Popover.Content>
    </Popover>
  );
}

export function MenuGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <p className={menuGroupLabel}>{label}</p>
      {children}
    </div>
  );
}

export function MenuRule() {
  return <hr className="my-1.5 border-t border-rule" />;
}

/** A row of the save menu that goes somewhere. */
const menuRowLink = cx(menuRow, "underline-offset-2 hover:underline");

/** A row of the save menu that acts. */
export function MenuAction({
  children,
  meta,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { meta?: React.ReactNode }) {
  return (
    <button type="button" className={cx(menuRow, className)} {...props}>
      <span className="flex min-w-0 items-center gap-2">{children}</span>
      {/* The meta glosses the action for the eye; the name stays the action's. */}
      {meta !== undefined && (
        <span aria-hidden className="shrink-0 text-[13px] text-ink-2">
          {meta}
        </span>
      )}
    </button>
  );
}
