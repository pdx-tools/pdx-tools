import { useSyncExternalStore } from "react";

/**
 * The plate's geometry. The canvas fills the window and never resizes; the
 * plate is the part of it inside the paper margins, and the clear area is
 * the plate less the inset beside it. Every number here is in CSS pixels.
 */
export type PlateLayout = "wide" | "narrow" | "phone";

export const PLATE_GEOMETRY = {
  wide: { top: 48, margin: 12, bottom: 56 },
  narrow: { top: 48, margin: 12, bottom: 56 },
  phone: { top: 48, margin: 6, bottom: 40 },
} as const satisfies Record<PlateLayout, PlateGeometry>;

type PlateGeometry = {
  /** The top margin, which holds the name and every control of the map. */
  top: number;
  /** Paper at the plate's left and right. */
  margin: number;
  /** The bottom margin, which holds the date block and the rule. */
  bottom: number;
};

/**
 * Below this the top margin has no room for the map tools, and the docked
 * inset leaves a sliver of map, so the tools go onto the plate and the inset
 * is a bottom sheet: phones and portrait tablets.
 */
const PHONE_QUERY = "(max-width: 840px)";
/** Below this the search is a button until it opens. */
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

/** What a phone's plate measures of the boxes on it. */
export type PlateCover = {
  /** How far down the plate the strip of map tools reaches. */
  top: number;
  /** How far up the plate the inset's sheet reaches. */
  sheet: number;
};

/**
 * The clear area as insets from the window: the plate less the docked inset,
 * `inset` pixels wide and 0 while it is collapsed. A phone's tools and sheet
 * lie on the plate, so there the clear area is what lies between them.
 *
 * Callers read it when the reader asks the camera to frame something. Panel
 * geometry changes never pan the camera on their own.
 */
export function clearAreaInsets(
  layout: PlateLayout,
  inset: number,
  cover: PlateCover,
): ClearAreaInsets {
  const { top, margin, bottom } = PLATE_GEOMETRY[layout];
  if (layout === "phone") {
    return { left: margin, right: margin, top: top + cover.top, bottom: bottom + cover.sheet };
  }
  return { left: margin, right: margin + inset, top, bottom };
}
