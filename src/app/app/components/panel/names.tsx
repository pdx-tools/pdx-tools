import type { KeyboardEvent, MouseEvent, ReactNode, SyntheticEvent } from "react";
import { cx } from "class-variance-authority";
import { focusRing } from "@/components/game/focusRing";
import { isAdding, useAdd } from "./nav";
import { setActions } from "./set";
import type { SubjectRow } from "./set";

/** The line under a name that opens a page. Nothing else is underlined. */
export const nameLine =
  "underline decoration-rule decoration-1 underline-offset-[3px] hover:decoration-ink group-hover/row:decoration-ink";

/** A name that opens a page. Under the pointer or the focus its land lights on the map. */
export function NameLink({
  children,
  onOpen,
  land,
}: {
  children: ReactNode;
  onOpen: () => void;
  land?: SubjectRow;
}) {
  // Its row lights another subject, and gets the light back when the pointer goes on.
  const light =
    land &&
    ((event: SyntheticEvent) => {
      event.stopPropagation();
      setActions.light(land);
    });
  const off = land && (() => setActions.light(null));
  const add = useAdd();
  const press = (event: MouseEvent | KeyboardEvent) => {
    event.stopPropagation();
    if (!isAdding(event) || !add(land)) onOpen();
  };
  return (
    <button
      type="button"
      data-row-name
      onClick={press}
      onKeyDown={(event) => {
        // Not every browser makes a click of Enter with a modifier.
        if (event.key !== "Enter" || !isAdding(event)) return;
        event.preventDefault();
        press(event);
      }}
      onPointerOver={light}
      onPointerLeave={off}
      onFocus={light}
      onBlur={off}
      className={cx("max-w-full min-w-0 truncate pb-px leading-5", nameLine, focusRing)}
    >
      {children}
    </button>
  );
}

/** For a box of quiet text after a name: what it has no room for goes, and takes none of the name's. */
export const vanishing =
  "h-[1lh] w-0 grow overflow-hidden font-normal whitespace-normal text-ink-2 before:inline-block before:w-px before:content-['']";

/**
 * A quiet word after the name of a row, there as a whole or not at all. `more`
 * follows it, and is the first to go.
 */
export function Quiet({
  children,
  more,
  className,
}: {
  children: ReactNode;
  more?: ReactNode;
  className?: string;
}) {
  return (
    // The room between the two is its own.
    <span data-quiet className={cx(vanishing, "-ml-[9px] pl-2", className)}>
      <span className="inline-block whitespace-nowrap">{children}</span>
      {more && <span className="inline-block whitespace-pre">{more}</span>}
    </span>
  );
}

/** A color of the game with an edge, so that one near the paper's stays visible */
export function Swatch({ color, className = "size-3" }: { color: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cx("block shrink-0 border border-game-rim", className)}
      style={{ backgroundColor: color }}
    />
  );
}
