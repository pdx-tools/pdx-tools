import type { ComponentProps } from "react";
import { cx } from "class-variance-authority";
import { Chevron } from "@/components/atlas/Menu";
import { focusRing } from "@/components/game/focusRing";

/** The button that opens the rest of a list, or folds it away again */
export function ShowAll({
  open,
  className,
  children,
  ...button
}: Omit<ComponentProps<"button">, "type"> & { open: boolean }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      className={cx(
        "inline-flex h-8 items-center gap-1.5 text-ink-2 hover:text-ink pointer-coarse:h-11",
        focusRing,
        className,
      )}
      {...button}
    >
      {children}
      <Chevron className={open ? "rotate-180" : undefined} />
    </button>
  );
}
