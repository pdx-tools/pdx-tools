import { useEffect, useMemo } from "react";
import type { MapController } from "@pdx.tools/map";
import { useSideBarContainer } from "../components/SideBarContainer";
import { useEu4Actions, useEu4Map } from "../store";
import { getEu4Worker } from "../worker";
import { captureException } from "@/lib/captureException";

/**
 * Provinces on the map: the one with the pointer, else the focused one, is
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
      go: (provinceId: number) =>
        void panToProvince(provinceId, sheet.containerRef.current?.getBoundingClientRect().width),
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
  return {
    hover: (provinceId: number | null) => {
      if (provinceId === null && s.hovered?.owner !== owner) return;
      s.hovered = provinceId === null ? null : { id: provinceId, owner };
      applyHighlight(map, s);
    },
    focus: (provinceId: number | null) => {
      if (provinceId === null && s.focused?.owner !== owner) return;
      s.focused = provinceId === null ? null : { id: provinceId, owner };
      applyHighlight(map, s);
    },
  };
}

type Held = { id: number; owner: object };

/**
 * The map has one highlight, which province details sets too, so letting go
 * puts back what was lit before.
 */
type Highlight = {
  hovered: Held | null;
  focused: Held | null;
  /** The map's color index of each province ID, once the worker answers. */
  colorIndex: Uint16Array | null;
  /** What the map shows once the rows let go. */
  rest: number | undefined;
  /** The rows have taken the highlight since they last let go. */
  engaged: boolean;
  shown: number | undefined;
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
  const lit = held === null ? null : (colorIndex[held.id] ?? null);
  // What to put back: the map's highlight when the rows take it, or once
  // another, such as a province picked on the map, changes it.
  if (s.engaged ? map.highlighted !== s.shown : lit !== null) {
    s.engaged = true;
    s.rest = map.highlighted;
    s.shown = map.highlighted;
  }
  if (!s.engaged) return;
  const want = lit ?? s.rest;
  if (want === s.shown) {
    if (lit === null) s.engaged = false;
    return;
  }
  s.busy = true;
  const done =
    want === undefined ? map.unhighlightProvince() : map.highlightProvince({ colorIndex: want });
  void Promise.resolve(done)
    .catch(captureException)
    .finally(() => {
      s.shown = want;
      s.busy = false;
      applyHighlight(map, s);
    });
}
