import type React from "react";
import { cx } from "class-variance-authority";
import { focusRingInset } from "@/components/game/focusRing";

/**
 * A cell with a full value behind its figure. The value shows over the cell on
 * hover and on focus, which is also a tap on a touch screen. The table has one
 * tab stop for its cells, and the arrow keys move from cell to cell.
 */
export const exactCell = cx(
  "relative after:pointer-events-none after:absolute after:right-1 after:bottom-full after:z-20",
  "after:rounded-plate after:border after:border-solid after:border-game-line-strong after:bg-game-panel-2",
  "after:px-1.5 after:py-0.5 after:font-game-num after:text-[12px] after:whitespace-nowrap after:text-game-ink-100",
  // Over the first row it would cover the head that the table goes by.
  "group-first/row:after:top-full group-first/row:after:bottom-auto",
  "after:opacity-0 after:transition-opacity after:content-[attr(data-exact)]",
  "hover:after:opacity-100 hover:after:delay-300 focus:after:opacity-100 data-dismissed:after:hidden",
  focusRingInset,
);

/**
 * The next cell with a full value from `cell` in the direction of an arrow key. Left
 * and right go through the rows in reading order, so they reach each such cell. Up and
 * down stay in the column.
 */
function nextExactCell(cell: HTMLTableCellElement, key: string): HTMLElement | null {
  const row = cell.parentElement;
  if (!(row instanceof HTMLTableRowElement)) return null;
  if (key === "ArrowLeft" || key === "ArrowRight") {
    // A narrow panel leaves out columns, whose cells take no focus.
    const cells = [...(row.parentElement?.querySelectorAll("td[data-exact]") ?? [])].filter((x) =>
      x.checkVisibility(),
    );
    const next = cells[cells.indexOf(cell) + (key === "ArrowLeft" ? -1 : 1)];
    return next instanceof HTMLElement ? next : null;
  }
  if (key !== "ArrowUp" && key !== "ArrowDown") return null;
  const step = key === "ArrowUp" ? "previousElementSibling" : "nextElementSibling";
  for (let next = row[step]; next instanceof HTMLTableRowElement; next = next[step]) {
    const below = next.cells[cell.cellIndex];
    if (below?.dataset.exact !== undefined) return below;
  }
  return null;
}

export function onExactCellKeyDown(event: React.KeyboardEvent<HTMLTableSectionElement>) {
  const cell = event.target;
  if (!(cell instanceof HTMLTableCellElement) || cell.dataset.exact === undefined) return;
  // The full value can cover other text. The first Escape hides it, and only that.
  if (event.key === "Escape" && cell.dataset.dismissed === undefined) {
    cell.dataset.dismissed = "";
    event.stopPropagation();
    return;
  }
  const next = nextExactCell(cell, event.key);
  if (!next) return;
  event.preventDefault();
  next.focus();
  next.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/**
 * A press anywhere on a row presses the link in its name, if it has one. The
 * link stays the row's focusable control, and the other controls keep their own
 * press.
 */
export function pressRowName(event: React.MouseEvent<HTMLTableRowElement>) {
  if (!(event.target instanceof Element) || event.target.closest("a, button, input, label")) return;
  if (!(window.getSelection()?.isCollapsed ?? true)) return;
  const { shiftKey, ctrlKey, metaKey } = event;
  event.currentTarget.cells[0]
    .querySelector("[data-row-name]")
    ?.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey, ctrlKey, metaKey }));
}

export function restoreExactValue(event: React.FocusEvent<HTMLTableSectionElement>) {
  delete event.target.dataset.dismissed;
}
