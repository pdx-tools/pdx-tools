import type React from "react";
import { DropdownMenu as Primitive } from "radix-ui";
import { cx } from "class-variance-authority";
import { useGameThemeContainer } from "@/components/GameThemeProvider";

/*
 * The atlas's menus: a framed paper box under its button, rows of 14px text,
 * a hover that is a paper step, and a check for the chosen radio. A menu of
 * actions opens on its first item.
 */

/**
 * The frame of a menu or a popover. It closes at once: one that fades out hands
 * focus back late, which closes a menu that was opened next.
 */
export const menuPanel =
  "z-1001 border-[1.5px] border-ink bg-paper-2 font-game-ui text-ink outline-none data-[state=closed]:!animate-none";

export const menuRow = cx(
  "flex w-full cursor-default items-center justify-between gap-4 px-3 py-1.5 text-left text-sm text-ink outline-none select-none",
  "hover:bg-hover focus-visible:bg-hover data-highlighted:bg-hover pointer-coarse:min-h-11",
  "disabled:text-edge disabled:hover:bg-transparent data-disabled:text-edge",
);

export const menuGroupLabel = "px-3 pt-2 pb-0.5 text-xs font-semibold text-ink-2";

export const Menu = Primitive.Root;
export const MenuTrigger = Primitive.Trigger;
export const MenuRadioGroup = Primitive.RadioGroup;

export function MenuContent({
  align = "start",
  ...props
}: Pick<React.ComponentProps<typeof Primitive.Content>, "align" | "aria-label" | "children">) {
  const container = useGameThemeContainer();
  return (
    <Primitive.Portal container={container ?? undefined}>
      <Primitive.Content
        sideOffset={4}
        align={align}
        collisionPadding={8}
        className={cx(
          menuPanel,
          "max-h-(--radix-dropdown-menu-content-available-height) min-w-60 overflow-y-auto py-1.5",
        )}
        // Focus comes back to the button a moment after the menu closes. By then a quick key can have
        // opened the next menu, which closes when it loses focus.
        onCloseAutoFocus={(event) => {
          if (document.activeElement?.closest("[role='menu']")) event.preventDefault();
        }}
        {...props}
      />
    </Primitive.Portal>
  );
}

function Check() {
  return (
    <svg viewBox="0 0 12 12" className="size-3 shrink-0" aria-hidden>
      <path d="M2 6.4 4.8 9 10 3" fill="none" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

export function MenuRadioItem({
  children,
  ...props
}: Omit<React.ComponentProps<typeof Primitive.RadioItem>, "className">) {
  return (
    <Primitive.RadioItem className={cx(menuRow, "data-[state=checked]:font-semibold")} {...props}>
      <span className="min-w-0 truncate">{children}</span>
      <Primitive.ItemIndicator>
        <Check />
      </Primitive.ItemIndicator>
    </Primitive.RadioItem>
  );
}

export function MenuCheckboxItem({
  children,
  ...props
}: Omit<React.ComponentProps<typeof Primitive.CheckboxItem>, "className">) {
  return (
    <Primitive.CheckboxItem className={menuRow} {...props}>
      <span className="min-w-0 truncate">{children}</span>
      <span className="grid size-3.5 place-items-center border border-ink">
        <Primitive.ItemIndicator>
          <Check />
        </Primitive.ItemIndicator>
      </span>
    </Primitive.CheckboxItem>
  );
}

export function MenuLabel({ children }: { children: React.ReactNode }) {
  return <Primitive.Label className={menuGroupLabel}>{children}</Primitive.Label>;
}

export function MenuSeparator() {
  return <Primitive.Separator className="my-1.5 border-t border-rule" />;
}

/** The ⌄ on a menu button. */
export function Chevron({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 12 12"
      className={cx("size-3 shrink-0", className)}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      aria-hidden
    >
      <path d="M2.5 4.5 6 8l3.5-3.5" />
    </svg>
  );
}
