import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Sheet } from "@/components/Sheet";
import { Button } from "@/components/Button";
import { cx } from "class-variance-authority";
import { MenuUnfoldIcon } from "@/components/icons/MenuUnfoldIcon";
import { MenuFoldIcon } from "@/components/icons/MenuFoldIcon";
import ArrowLeftIcon from "@heroicons/react/24/outline/ArrowLeftIcon";

/** A drilldown sheet over the chart drawer. It's non-modal so the map stays
 * visible and interactive while it's open. */
export const SheetExpansion = ({
  children,
  title,
  subtitle,
  open,
  onOpenChange,
  onBack,
  opener,
}: {
  children: ReactNode;
  title: ReactNode;
  /** A line under the title */
  subtitle?: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onBack?: () => void;
  /** What opened the sheet, or showed it something else, when not what had focus on open */
  opener?: HTMLElement;
}) => {
  const [expanded, setExpanded] = useState(false);
  // Focus goes back to what opened the sheet, unless that has gone since
  const returnTo = useRef<Element | null>(null);
  useEffect(() => {
    if (opener) returnTo.current = opener;
  }, [opener]);
  return (
    <Sheet modal={false} open={open} onOpenChange={onOpenChange}>
      <Sheet.Content
        side="right"
        onInteractOutside={(e) => e.preventDefault()}
        onOpenAutoFocus={() => (returnTo.current = opener ?? document.activeElement)}
        onCloseAutoFocus={(e) => {
          const target = returnTo.current;
          if (target instanceof HTMLElement && target.isConnected) {
            e.preventDefault();
            target.focus();
          }
        }}
        className={cx(
          "flex flex-col bg-white pt-4 transition-[width] duration-200 dark:bg-slate-900",
          expanded ? "w-full" : "w-[900px] max-w-full",
        )}
      >
        <Sheet.Header className="z-1 flex items-center gap-2 px-4 pb-4 shadow-md">
          <Sheet.Close />
          <Button shape="square" onClick={() => setExpanded(!expanded)} className="hidden md:flex">
            {expanded ? (
              <MenuUnfoldIcon className="h-4 w-4" />
            ) : (
              <MenuFoldIcon className="h-4 w-4" />
            )}
            <span className="sr-only">{expanded ? "Fold" : "Expand"}</span>
          </Button>
          {onBack && (
            <Button variant="ghost" shape="square" onClick={onBack}>
              <ArrowLeftIcon className="h-4 w-4" />
              <span className="sr-only">Back</span>
            </Button>
          )}
          <div className="flex min-w-0 flex-col">
            <Sheet.Title>{title}</Sheet.Title>
            {subtitle && (
              <div className="text-sm text-gray-600 dark:text-slate-400">{subtitle}</div>
            )}
          </div>
        </Sheet.Header>
        <Sheet.Body className="px-4 pt-6">{children}</Sheet.Body>
      </Sheet.Content>
    </Sheet>
  );
};
