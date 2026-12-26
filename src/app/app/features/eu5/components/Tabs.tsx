import React from "react";
import { Tabs as TabsPrimitive } from "radix-ui";
import { cx } from "class-variance-authority";
import { focusRing } from "@/components/game/focusRing";

// A component of its own: parts set on Radix's root would replace those of `Tabs`.
const GameTabsRoot = (props: React.ComponentProps<typeof TabsPrimitive.Root>) => (
  <TabsPrimitive.Root {...props} />
);

export const GameTabs = GameTabsRoot as typeof GameTabsRoot & {
  List: typeof GameTabsList;
  Trigger: typeof GameTabsTrigger;
  Content: typeof GameTabsContent;
};

const GameTabsList = React.forwardRef<
  React.ComponentRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>
>(function GameTabsList({ className, ...props }, ref) {
  return (
    <TabsPrimitive.List
      ref={ref}
      className={cx(
        // A country's six tabs close up in a narrow inset, and then stand three by two.
        "flex overflow-x-auto border-b border-game-line-strong @max-[360px]/inset:grid @max-[360px]/inset:grid-cols-3",
        className,
      )}
      {...props}
    />
  );
});
GameTabs.List = GameTabsList;

interface GameTabsTriggerProps extends React.ComponentPropsWithoutRef<
  typeof TabsPrimitive.Trigger
> {
  count?: number;
}

const GameTabsTrigger = React.forwardRef<
  React.ComponentRef<typeof TabsPrimitive.Trigger>,
  GameTabsTriggerProps
>(function GameTabsTrigger({ className, count, children, ...props }, ref) {
  return (
    <TabsPrimitive.Trigger
      ref={ref}
      className={cx(
        "relative flex h-8 items-center justify-center gap-1 px-2.5 @max-[460px]/inset:px-1.5 @max-[400px]/inset:px-1 pointer-coarse:h-11",
        "font-game-ui text-[12.5px] whitespace-nowrap text-game-ink-500 @max-[460px]/inset:font-game-num",
        "transition-colors hover:text-game-ink-300",
        "data-[state=active]:text-game-ink-100",
        "after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full",
        "after:bg-transparent data-[state=active]:after:bg-game-accent-300",
        focusRing,
        "disabled:pointer-events-none disabled:opacity-40",
        className,
      )}
      {...props}
    >
      {children}
      {count !== undefined && (
        <span className="rounded-plate bg-game-panel-2 px-1 font-game-num text-[12px] text-game-ink-500">
          {count}
        </span>
      )}
    </TabsPrimitive.Trigger>
  );
});
GameTabs.Trigger = GameTabsTrigger;

const GameTabsContent = React.forwardRef<
  React.ComponentRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(function GameTabsContent({ className, ...props }, ref) {
  return (
    <TabsPrimitive.Content ref={ref} className={cx("pt-3", focusRing, className)} {...props} />
  );
});
GameTabs.Content = GameTabsContent;
