import { useSyncExternalStore } from "react";
import { PLATE_GEOMETRY } from "./plateLayout";

/**
 * The docked inset's width, which the reader drags. The choice is kept in
 * `localStorage` as it was made, and fitted to the window when it is drawn,
 * so a small window does not narrow the inset of a large one.
 */
const STORAGE_KEY = "pdx-inset-width";

/** The narrowest inset whose tables still read. */
export const INSET_MIN = 320;
/** Past this a table's names and figures are too far apart to read across. */
const INSET_MAX = 1120;
/** The map beside the widest inset. */
const MAP_MIN = 320;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function readChoice(): number | null {
  try {
    return Number(localStorage.getItem(STORAGE_KEY)) || null;
  } catch {
    return null;
  }
}

/** The reader's width, or null without one; undefined until it is read. */
let choice: number | null | undefined;
const listeners = new Set<() => void>();

/** Store a width and draw it. Null forgets the choice, for the default width. */
export function setInsetWidth(next: number | null) {
  choice = next;
  try {
    if (next === null) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, String(next));
  } catch {
    // Without storage the choice lasts until the page reloads.
  }
  listeners.forEach((listener) => listener());
}

/** The widest inset this window has room for. */
function insetMax(): number {
  const plate = window.innerWidth - 2 * PLATE_GEOMETRY.wide.margin;
  return clamp(plate - MAP_MIN, INSET_MIN, INSET_MAX);
}

/**
 * 480px in a 1440px window, and somewhat more or less with the window, but
 * never so narrow that a table drops a column out of view.
 */
const defaultWidth = () => clamp(Math.round(264 + 0.15 * window.innerWidth), 430, 560);

/** The width drawn now, for code that reads it outside a render. */
export function insetWidth(): number {
  if (choice === undefined) choice = readChoice();
  return clamp(choice ?? defaultWidth(), INSET_MIN, insetMax());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("resize", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("resize", listener);
  };
}

export function useInsetWidth(): number {
  return useSyncExternalStore(subscribe, insetWidth, () => 480);
}

export function useInsetMax(): number {
  return useSyncExternalStore(subscribe, insetMax, () => INSET_MAX);
}
