import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Sheet } from "@/components/Sheet";
import { SideBarContainerProvider } from "./SideBarContainer";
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
  shows,
}: {
  children: ReactNode;
  title: ReactNode;
  /** A line under the title */
  subtitle?: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onBack?: () => void;
  /** What the sheet shows: a change from outside the sheet moves where focus goes back to */
  shows?: unknown;
}) => {
  const [expanded, setExpanded] = useState(false);
  // Focus goes back to what last opened the sheet or changed what it shows
  // from outside it, unless that has gone since. This runs before the sheet
  // takes focus, and after a pressed row within it has gone, leaving the body.
  const content = useRef<HTMLDivElement>(null);
  const returnTo = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (open && focused !== document.body && !content.current?.contains(focused)) {
      returnTo.current = focused;
    }
  }, [open, shows]);
  // A pan from within folds an expanded sheet first, once its width has eased back
  const fold = async () => {
    if (!expanded) return;
    setExpanded(false);
    await new Promise((resolve) => setTimeout(resolve, 250));
  };
  return (
    // Pans from within keep what's shown clear of the sheet as well as the drawer under it
    <SideBarContainerProvider containerRef={content} fold={fold}>
      <Sheet modal={false} open={open} onOpenChange={onOpenChange}>
        <Sheet.Content
          ref={content}
          side="right"
          onInteractOutside={(e) => e.preventDefault()}
          // Escape first clears what an element within holds, as a chart's focused mark
          onEscapeKeyDown={(e) => {
            if (e.target instanceof Element && e.target.closest("[data-takes-escape]")) {
              e.preventDefault();
            }
          }}
          onCloseAutoFocus={(e) => {
            // Used once, so a later open records its own
            const target = returnTo.current;
            returnTo.current = null;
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
            <Button
              shape="square"
              onClick={() => setExpanded(!expanded)}
              className="hidden md:flex"
            >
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
    </SideBarContainerProvider>
  );
};
