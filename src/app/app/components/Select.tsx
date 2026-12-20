import React from "react";
import { Select as SelectPrimitive } from "radix-ui";
import { cx } from "class-variance-authority";
import CheckIcon from "@heroicons/react/24/outline/CheckIcon";
import { useGameThemeContainer } from "@/components/GameThemeProvider";

const SelectRoot = (props: React.ComponentProps<typeof SelectPrimitive.Root>) => (
  <SelectPrimitive.Root {...props} />
);

export const Select = SelectRoot as typeof SelectRoot & {
  Group: typeof SelectPrimitive.Group;
  Value: typeof SelectPrimitive.Value;
  Icon: typeof SelectPrimitive.Icon;
  Trigger: typeof SelectTrigger;
  Content: typeof SelectContent;
  Label: typeof SelectLabel;
  Item: typeof SelectItem;
  Separator: typeof SelectSeparator;
};
Select.Group = SelectPrimitive.Group;
Select.Value = SelectPrimitive.Value;
Select.Icon = SelectPrimitive.Icon;

const SelectTrigger = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger>
>(function SelectTrigger({ className, children, ...props }, ref) {
  return (
    <SelectPrimitive.Trigger
      ref={ref}
      className={cx(
        "flex items-baseline justify-between gap-1 rounded-md border border-solid border-gray-400 bg-transparent text-sm ring-offset-white placeholder:text-gray-500 focus:ring-2 focus:ring-offset-2 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-600",
        className,
      )}
      {...props}
    >
      {children}
    </SelectPrimitive.Trigger>
  );
});
Select.Trigger = SelectTrigger;

const SelectContent = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content>
>(function SelectContent({ className, children, position = "popper", ...props }, ref) {
  const container = useGameThemeContainer();

  return (
    <SelectPrimitive.Portal container={container ?? undefined}>
      <SelectPrimitive.Content
        ref={ref}
        className={cx(
          "relative z-1001 min-w-24 overflow-hidden rounded-md border bg-white shadow-md data-[side=bottom]:[--tw-enter-translate-y:-0.5rem] data-[side=left]:[--tw-enter-translate-x:0.5rem] data-[side=right]:[--tw-enter-translate-x:-0.5rem] data-[side=top]:[--tw-enter-translate-y:0.5rem] data-[state=closed]:animate-exit data-[state=closed]:[--tw-exit-opacity:0] data-[state=closed]:[--tw-exit-scale:0.95] data-[state=open]:animate-enter data-[state=open]:[--tw-enter-opacity:0] data-[state=open]:[--tw-enter-scale:0.95] motion-reduce:!animate-none dark:border-gray-600 dark:bg-slate-700",
          position === "popper" &&
            "data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1",
          className,
        )}
        position={position}
        {...props}
      >
        <SelectPrimitive.Viewport
          className={cx(
            "flex flex-col p-1",
            position === "popper" &&
              "h-(--radix-select-trigger-height) w-full min-w-(--radix-select-trigger-width)",
          )}
        >
          {children}
        </SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
});
Select.Content = SelectContent;

const SelectLabel = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.Label>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Label>
>(function SelectLabel({ className, ...props }, ref) {
  return (
    <SelectPrimitive.Label
      ref={ref}
      className={cx("py-1.5 pr-2 pl-8 text-sm font-semibold", className)}
      {...props}
    />
  );
});
Select.Label = SelectLabel;

const SelectItem = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item> & {
    /** Small text after the item's name, shown only in the list. */
    hint?: string;
  }
>(function SelectItem({ className, children, hint, ...props }, ref) {
  return (
    <SelectPrimitive.Item
      ref={ref}
      className={cx(
        "relative flex w-full cursor-default items-center rounded-sm py-1.5 pr-2 pl-8 text-sm outline-none select-none focus:bg-sky-100 focus:text-sky-800 data-disabled:pointer-events-none data-disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <CheckIcon className="h-4 w-4" />
        </SelectPrimitive.ItemIndicator>
      </span>

      {/* Radix portals the selected item's children into the trigger. Wrap
          them in an element so React removes that element when the selection
          changes: Google Translate replaces bare text nodes, and removing one
          it replaced crashes React. */}
      <SelectPrimitive.ItemText>
        <span>{children}</span>
      </SelectPrimitive.ItemText>
      {hint && (
        <span className="ml-4 grow text-right text-xs text-gray-500 dark:text-gray-400">
          {hint}
        </span>
      )}
    </SelectPrimitive.Item>
  );
});
Select.Item = SelectItem;

const SelectSeparator = React.forwardRef<
  React.ComponentRef<typeof SelectPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Separator>
>(function SelectSeparator({ className, ...props }, ref) {
  return (
    <SelectPrimitive.Separator
      ref={ref}
      className={cx("-mx-1 my-1 h-px bg-gray-500", className)}
      {...props}
    />
  );
});
Select.Separator = SelectSeparator;
