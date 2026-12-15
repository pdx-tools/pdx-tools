import React from "react";
import { ToggleGroup as ToggleGroupPrimitive } from "radix-ui";
import { cva, cx } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";

const ToggleGroupRoot = React.forwardRef<
  React.ComponentRef<typeof ToggleGroupPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof ToggleGroupPrimitive.Root>
>(function ToggleGroupRoot({ className, ...props }, ref) {
  return <ToggleGroupPrimitive.Root ref={ref} className={className} {...props} />;
});

const toggleGroupItemVariants = cva("focus-visible:z-10", {
  variants: {
    variant: {
      pill: "rounded px-2 py-1 text-xs font-semibold text-slate-400 transition hover:bg-white/5 hover:text-slate-200 data-[state=on]:bg-sky-500/20 data-[state=on]:text-sky-200",
      segment:
        "rounded px-3 py-1 text-sm font-medium text-gray-600 transition hover:text-gray-900 data-[state=on]:bg-white data-[state=on]:text-gray-900 data-[state=on]:shadow-sm dark:text-slate-400 dark:hover:text-slate-200 dark:data-[state=on]:bg-slate-700 dark:data-[state=on]:text-white",
      card: "group flex w-full items-start justify-between gap-3 rounded-2xl border border-white/5 bg-white/3 px-4 py-3 text-left text-slate-200 transition-all hover:border-sky-400/40 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/60 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 data-[state=on]:border-sky-400/60 data-[state=on]:bg-sky-500/15 data-[state=on]:text-sky-100 data-[state=on]:shadow-sm data-[state=on]:shadow-sky-500/20",
    },
  },
  defaultVariants: {
    variant: "pill",
  },
});

type ToggleGroupItemProps = React.ComponentPropsWithoutRef<typeof ToggleGroupPrimitive.Item> &
  VariantProps<typeof toggleGroupItemVariants>;

const ToggleGroupItem = React.forwardRef<
  React.ComponentRef<typeof ToggleGroupPrimitive.Item>,
  ToggleGroupItemProps
>(function ToggleGroupItem({ className, variant = "pill", ...props }, ref) {
  return (
    <ToggleGroupPrimitive.Item
      ref={ref}
      className={cx(toggleGroupItemVariants({ variant }), className)}
      {...props}
    />
  );
});
export const ToggleGroup = Object.assign(ToggleGroupRoot, {
  Item: ToggleGroupItem,
}) as typeof ToggleGroupRoot & {
  Item: typeof ToggleGroupItem;
};
