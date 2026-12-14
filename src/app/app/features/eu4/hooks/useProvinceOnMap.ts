import { useEffect, useMemo } from "react";
import type { MapController } from "@pdx.tools/map";
import { useSideBarContainer } from "../components/SideBarContainer";
import { useEu4Actions, useEu4Map } from "../store";
import { getEu4Worker } from "../worker";
import { captureException } from "@/lib/captureException";

/**
 * Provinces on the map: the ones with the pointer, else the focused ones, are
 * lit, and going to one pans the map to it, clear of the sheet.
 */
export function useProvinceOnMap() {
  const map = useEu4Map();
  const { panToProvince } = useEu4Actions();
  const sheet = useSideBarContainer();
  const highlight = useMemo(() => provinceHighlight(map), [map]);
  useEffect(
    () => () => {
      highlight.hover(null);
      highlight.focus(null);
    },
    [highlight],
  );
  return useMemo(
    () => ({
      hover: highlight.hover,
      focus: highlight.focus,
      go: (provinces: number | readonly number[]) =>
        void panToProvince(provinces, sheet.containerRef.current?.getBoundingClientRect().width),
    }),
    [highlight, panToProvince, sheet],
  );
}

/**
 * A user of the highlight that every province list of the map shares. It
 * lets go of only what it holds, so one that unmounts, as a scrolled row
 * does, leaves the others' province lit.
 */
export function provinceHighlight(map: MapController) {
  const s = highlightOf(map);
  const owner = {};
  const held = (provinces: Provinces) =>
    provinces === null
      ? null
      : { ids: typeof provinces === "number" ? [provinces] : provinces, owner };
  return {
    hover: (provinces: Provinces) => {
      if (provinces === null && s.hovered?.owner !== owner) return;
      s.hovered = held(provinces);
      applyHighlight(map, s);
    },
    focus: (provinces: Provinces) => {
      if (provinces === null && s.focused?.owner !== owner) return;
      s.focused = held(provinces);
      applyHighlight(map, s);
    },
  };
}

type Provinces = number | readonly number[] | null;
type Held = { ids: readonly number[]; owner: object };
type ColorIndices = readonly number[] | undefined;
const same = (a: ColorIndices, b: ColorIndices) => a?.join() === b?.join();

/**
 * The map has one highlight, of one province or several, which province
 * details sets too, so letting go puts back what was lit before.
 */
type Highlight = {
  hovered: Held | null;
  focused: Held | null;
  /** The map's color index of each province ID, once the worker answers. */
  colorIndex: Uint16Array | null;
  /** What the map shows once the rows let go. */
  rest: ColorIndices;
  /** The rows have taken the highlight since they last let go. */
  engaged: boolean;
  shown: ColorIndices;
  busy: boolean;
};

const highlights = new WeakMap<MapController, Highlight>();

function highlightOf(map: MapController) {
  let s = highlights.get(map);
  if (!s) {
    s = {
      hovered: null,
      focused: null,
      colorIndex: null,
      rest: undefined,
      engaged: false,
      shown: undefined,
      busy: false,
    };
    highlights.set(map, s);
  }
  return s;
}

/** Ask the map for the wanted highlight, one call at a time, so the latest wish wins. */
function applyHighlight(map: MapController, s: Highlight) {
  if (s.busy) return;
  const colorIndex = s.colorIndex;
  if (!colorIndex) {
    s.busy = true;
    // A failure is asked again at the next wish.
    void getEu4Worker()
      .eu4GetProvinceIdToColorIndex()
      .then(
        (x) => {
          s.colorIndex = x;
          s.busy = false;
          applyHighlight(map, s);
        },
        (error) => {
          s.busy = false;
          captureException(error);
        },
      );
    return;
  }
  const held = s.hovered ?? s.focused;
  const indices = held?.ids.flatMap((id) => colorIndex[id] ?? []) ?? [];
  const lit = indices.length > 0 ? indices : null;
  // What to put back: the map's highlight when the rows take it, or once
  // another, such as a province picked on the map, changes it.
  if (s.engaged ? !same(map.highlighted, s.shown) : lit !== null) {
    s.engaged = true;
    s.rest = map.highlighted;
    s.shown = map.highlighted;
  }
  if (!s.engaged) return;
  const want = lit ?? s.rest;
  if (same(want, s.shown)) {
    if (lit === null) s.engaged = false;
    return;
  }
  s.busy = true;
  const done =
    want === undefined ? map.unhighlightProvince() : map.highlightProvince({ colorIndices: want });
  void Promise.resolve(done)
    .catch(captureException)
    .finally(() => {
      s.shown = want;
      s.busy = false;
      applyHighlight(map, s);
    });
}
