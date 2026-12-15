import { createContext, useContext, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { Sheet } from "@/components/Sheet";
import { Button } from "@/components/Button";
import { cx } from "class-variance-authority";
import { MenuUnfoldIcon } from "@/components/icons/MenuUnfoldIcon";
import { MenuFoldIcon } from "@/components/icons/MenuFoldIcon";
import ArrowLeftIcon from "@heroicons/react/24/outline/ArrowLeftIcon";

const SubtitleSlot = createContext<HTMLElement | null>(null);

/** A line under the title of the sheet that holds it, from the sheet's content */
export function SheetSubtitle({ children }: { children: ReactNode }) {
  const slot = useContext(SubtitleSlot);
  return slot && createPortal(children, slot);
}

/** A drilldown sheet over the chart drawer. It's non-modal so the map stays
 * visible and interactive while it's open. */
export const SheetExpansion = ({
  children,
  title,
  open,
  onOpenChange,
  onBack,
}: {
  children: ReactNode;
  title: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onBack?: () => void;
}) => {
  const [expanded, setExpanded] = useState(false);
  const [subtitle, setSubtitle] = useState<HTMLElement | null>(null);
  const opener = useRef<Element | null>(null);
  return (
    <Sheet modal={false} open={open} onOpenChange={onOpenChange}>
      <Sheet.Content
        side="right"
        onInteractOutside={(e) => e.preventDefault()}
        // Focus goes back to what opened the sheet, unless that has gone since
        onOpenAutoFocus={() => (opener.current = document.activeElement)}
        onCloseAutoFocus={(e) => {
          if (opener.current instanceof HTMLElement && opener.current.isConnected) {
            e.preventDefault();
            opener.current.focus();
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
            <div ref={setSubtitle} className="text-sm text-gray-600 dark:text-slate-400" />
          </div>
        </Sheet.Header>
        <Sheet.Body className="px-4 pt-6">
          <SubtitleSlot.Provider value={subtitle}>{children}</SubtitleSlot.Provider>
        </Sheet.Body>
      </Sheet.Content>
    </Sheet>
  );
};
