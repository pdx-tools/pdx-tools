import type React from "react";
import { cx } from "class-variance-authority";
import { Popover } from "@/components/Popover";
import { atlasTextButton } from "./buttons";
import { Chevron, menuGroupLabel, menuPanel, menuRow } from "./Menu";

/**
 * The save menu: the title block's first line names what is open, and opens
 * the actions on it. Its sections stay mounted while it is open, so a row
 * can carry progress (an upload, a download) in place.
 */
export function SaveMenu({
  label,
  children,
}: {
  /** The playthrough, as the button reads. */
  label: string;
  children: React.ReactNode;
}) {
  return (
    <Popover>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={`${label}, save menu`}
          className={cx(atlasTextButton, "-ml-0.5 max-w-full")}
        >
          <span className="truncate">{label}</span>
          <Chevron />
        </button>
      </Popover.Trigger>
      <Popover.Content
        side="bottom"
        align="start"
        sideOffset={6}
        collisionPadding={8}
        className={cx(menuPanel, "w-72 max-w-[calc(100vw-16px)] p-0")}
      >
        <div className="max-h-[calc(var(--radix-popover-content-available-height)-8px)] overflow-y-auto py-1.5">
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
export const menuRowLink = cx(menuRow, "underline-offset-2 hover:underline");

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
