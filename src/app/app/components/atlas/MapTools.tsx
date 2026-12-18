import React from "react";
import type { ReactNode } from "react";
import { cx } from "class-variance-authority";
import { Kbd } from "@/components/game/Kbd";
import { Tooltip } from "@/components/Tooltip";
import { atlasIconButton } from "./buttons";
import { Menu, MenuCheckboxItem, MenuContent, MenuSeparator, MenuTrigger } from "./Menu";
import { usePlateLayout } from "./plateLayout";

/**
 * The map tools: one framed row of icon buttons at the top right of the clear
 * area. A phone sets them two by two, which leaves the title block its width.
 */
export function MapTools({ children }: { children: ReactNode }) {
  const phone = usePlateLayout() === "phone";
  return (
    <div
      role="toolbar"
      aria-label="Map tools"
      className={cx(
        "pointer-events-auto border-[1.5px] border-ink bg-paper-2 [&>*]:border-rule",
        phone
          ? "grid grid-cols-2 [&>*:nth-child(even)]:border-l [&>*:nth-child(n+3)]:border-t"
          : "flex [&>*+*]:border-l",
      )}
    >
      {children}
    </div>
  );
}

const toolButton = cx(atlasIconButton, "size-8");

export const ToolButton = React.forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string; shortcut?: string }
>(function ToolButton({ label, shortcut, className, children, ...props }, ref) {
  return (
    <Tooltip>
      <Tooltip.Trigger asChild>
        <button
          ref={ref}
          type="button"
          aria-label={label}
          className={cx(toolButton, className)}
          {...props}
        >
          {children}
        </button>
      </Tooltip.Trigger>
      <Tooltip.Content side="bottom" className="flex items-center gap-2 text-xs">
        {label}
        {shortcut && <Kbd>{shortcut}</Kbd>}
      </Tooltip.Content>
    </Tooltip>
  );
});

export type Layer = {
  label: string;
  /** The key that shows or hides the layer. */
  shortcut?: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
};

/**
 * What the map draws over its paint. Where the map tools collapse, the menu
 * takes in the tools that do not fit, under the layers, and its label names
 * them too.
 */
export function LayersMenu({
  label = "Layers",
  layers,
  collapsed,
}: {
  label?: string;
  layers: Layer[];
  collapsed?: ReactNode;
}) {
  return (
    <Menu modal={false}>
      <MenuTrigger asChild>
        <ToolButton label={label}>
          <svg
            viewBox="0 0 16 16"
            className="size-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            aria-hidden
          >
            <path d="m8 2 6 3.2L8 8.4 2 5.2 8 2Z" />
            <path d="m2 8 6 3.2L14 8" />
            <path d="m2 10.8 6 3.2 6-3.2" />
          </svg>
        </ToolButton>
      </MenuTrigger>
      <MenuContent align="end">
        {layers.map((layer) => (
          <MenuCheckboxItem
            key={layer.label}
            aria-keyshortcuts={layer.shortcut}
            checked={layer.checked}
            onCheckedChange={layer.onCheckedChange}
            onSelect={(event) => event.preventDefault()}
          >
            {layer.label}
            {layer.shortcut && (
              <span aria-hidden className="ml-2">
                <Kbd>{layer.shortcut}</Kbd>
              </span>
            )}
          </MenuCheckboxItem>
        ))}
        {collapsed && (
          <>
            <MenuSeparator />
            {collapsed}
          </>
        )}
      </MenuContent>
    </Menu>
  );
}
