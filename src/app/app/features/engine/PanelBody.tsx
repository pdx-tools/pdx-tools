import type { ReactNode } from "react";
import { cx } from "class-variance-authority";
import { atlasTextButton } from "@/components/atlas/buttons";
import { ErrorCatcher } from "@/features/errors";
import { usePanelNav, useScrollPlace } from "@/components/panel/nav";

/** The part of an inset that scrolls. A page that fails leaves the inset and its path. */
export function PanelBody({
  isStale = false,
  children,
}: {
  /** The figures are of another date than the map, so they are gray. */
  isStale?: boolean;
  children: ReactNode;
}) {
  const { pageKey } = usePanelNav();
  const box = useScrollPlace<HTMLDivElement>();
  return (
    <div
      ref={box}
      className={cx(
        "min-h-0 flex-1 overflow-x-hidden overflow-y-auto pt-1",
        isStale && "grayscale",
      )}
      data-ink={isStale ? "stale" : undefined}
    >
      {/* It stays while pages come and go, so that its height tells of each. */}
      <div>
        <ErrorCatcher
          key={pageKey}
          fallback={({ resetError }) => (
            <p className="p-4 text-[13px] text-ink-2">
              Could not show this panel.{" "}
              <button type="button" className={atlasTextButton} onClick={resetError}>
                Try again
              </button>
            </p>
          )}
        >
          {children}
        </ErrorCatcher>
      </div>
    </div>
  );
}
