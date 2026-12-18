import React from "react";
import { DropdownMenu as Primitive } from "radix-ui";
import { cx } from "class-variance-authority";
import { useGameThemeContainer } from "@/components/GameThemeProvider";

/**
 * The atlas's menus: a framed paper box under its button, rows of 14px text,
 * a hover that is a paper step, and a check for the chosen radio. A menu of
 * actions opens on its first item.
 */
export const menuPanel =
  "z-1001 min-w-60 border-[1.5px] border-ink bg-paper-2 py-1.5 font-game-ui text-ink outline-none";

export const menuRow = cx(
  "flex w-full cursor-default items-center justify-between gap-4 px-3 py-1.5 text-left text-sm text-ink outline-none select-none",
  "hover:bg-hover focus-visible:bg-hover data-highlighted:bg-hover",
  "disabled:text-edge disabled:hover:bg-transparent data-disabled:text-edge",
);

export const menuGroupLabel = "px-3 pt-2 pb-0.5 text-xs font-semibold text-ink-2";

export const Menu = Primitive.Root;
export const MenuTrigger = Primitive.Trigger;
export const MenuRadioGroup = Primitive.RadioGroup;

export const MenuContent = React.forwardRef<
  React.ComponentRef<typeof Primitive.Content>,
  React.ComponentPropsWithoutRef<typeof Primitive.Content>
>(function MenuContent({ className, sideOffset = 4, align = "start", ...props }, ref) {
  const container = useGameThemeContainer();
  return (
    <Primitive.Portal container={container ?? undefined}>
      <Primitive.Content
        ref={ref}
        sideOffset={sideOffset}
        align={align}
        collisionPadding={8}
        className={cx(
          menuPanel,
          "max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto",
          className,
        )}
        {...props}
      />
    </Primitive.Portal>
  );
});

function Check() {
  return (
    <svg viewBox="0 0 12 12" className="size-3 shrink-0" aria-hidden>
      <path d="M2 6.4 4.8 9 10 3" fill="none" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

export const MenuRadioItem = React.forwardRef<
  React.ComponentRef<typeof Primitive.RadioItem>,
  React.ComponentPropsWithoutRef<typeof Primitive.RadioItem>
>(function MenuRadioItem({ className, children, ...props }, ref) {
  return (
    <Primitive.RadioItem
      ref={ref}
      className={cx(menuRow, "data-[state=checked]:font-semibold", className)}
      {...props}
    >
      <span className="min-w-0 truncate">{children}</span>
      <Primitive.ItemIndicator>
        <Check />
      </Primitive.ItemIndicator>
    </Primitive.RadioItem>
  );
});

export const MenuCheckboxItem = React.forwardRef<
  React.ComponentRef<typeof Primitive.CheckboxItem>,
  React.ComponentPropsWithoutRef<typeof Primitive.CheckboxItem>
>(function MenuCheckboxItem({ className, children, ...props }, ref) {
  return (
    <Primitive.CheckboxItem ref={ref} className={cx(menuRow, className)} {...props}>
      <span className="min-w-0 truncate">{children}</span>
      <span className="grid size-3.5 place-items-center border border-ink">
        <Primitive.ItemIndicator>
          <Check />
        </Primitive.ItemIndicator>
      </span>
    </Primitive.CheckboxItem>
  );
});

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
