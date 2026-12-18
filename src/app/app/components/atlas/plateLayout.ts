import { useSyncExternalStore } from "react";

/**
 * The plate's geometry. The canvas fills the window and never resizes; the
 * plate is the part of it inside the paper margins, and the clear area is
 * the plate less what floats over it. Every number here is in CSS pixels.
 */
export type PlateLayout = "wide" | "narrow" | "phone";

export const PLATE_GEOMETRY = {
  wide: { margin: 12, bottom: 56, gap: 16, inset: 480 },
  narrow: { margin: 12, bottom: 56, gap: 16, inset: 420 },
  phone: { margin: 6, bottom: 40, gap: 8, inset: 0 },
} as const satisfies Record<PlateLayout, PlateGeometry>;

type PlateGeometry = {
  /** Paper around the plate on the top, left and right. */
  margin: number;
  /** The bottom margin, which holds the date block and the rule. */
  bottom: number;
  /** Floating boxes sit this far in from the neat line. */
  gap: number;
  /** Width of the docked inset; on a phone the inset is a bottom sheet. */
  inset: number;
};

/**
 * Below this the docked inset leaves the top line no room for the title
 * block and search beside it (268 + 12 + 70px of a plate less 420 + 32px), so
 * the inset is a bottom sheet: phones and portrait tablets.
 */
const PHONE_QUERY = "(max-width: 840px)";
const NARROW_QUERY = "(max-width: 1280px)";

/** The layout now, for code that reads it outside a render. */
export function plateLayout(): PlateLayout {
  if (window.matchMedia(PHONE_QUERY).matches) return "phone";
  if (window.matchMedia(NARROW_QUERY).matches) return "narrow";
  return "wide";
}

function subscribe(listener: () => void) {
  const queries = [PHONE_QUERY, NARROW_QUERY].map((query) => window.matchMedia(query));
  queries.forEach((query) => query.addEventListener("change", listener));
  return () => queries.forEach((query) => query.removeEventListener("change", listener));
}

export function usePlateLayout(): PlateLayout {
  return useSyncExternalStore(subscribe, plateLayout, () => "wide");
}

type ClearAreaInsets = { left: number; right: number; top: number; bottom: number };

/** What a phone's plate measures of the boxes that span it. */
export type PlateCover = {
  /** How far down the plate the top line reaches. */
  top: number;
  /** How far up the plate the inset's sheet reaches. */
  sheet: number;
};

/**
 * The clear area as insets from the window: the plate less the docked inset
 * on its side. The title block and the tools float over its corners, so the
 * camera does not inset for them. A phone's top line and sheet span the
 * plate, so there the clear area is what lies between them.
 *
 * Callers read it when the reader asks the camera to frame something. Panel
 * geometry changes never pan the camera on their own.
 */
export function clearAreaInsets(
  layout: PlateLayout,
  insetOpen: boolean,
  cover: PlateCover,
): ClearAreaInsets {
  const { margin, bottom, gap, inset } = PLATE_GEOMETRY[layout];
  if (layout === "phone") {
    return { left: margin, right: margin, top: margin + cover.top, bottom: bottom + cover.sheet };
  }
  return { left: margin, top: margin, right: margin + (insetOpen ? inset + gap : 0), bottom };
}
