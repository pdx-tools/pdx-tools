import { useEffect, useMemo } from "react";
import type { MapController } from "@pdx.tools/map";
import { useSideBarContainer } from "../components/SideBarContainer";
import { useEu4Actions, useEu4Map } from "../store";
import { getEu4Worker } from "../worker";
import { captureException } from "@/lib/captureException";

/**
 * Rows of provinces on the map: the row with the pointer, else the focused
 * row, lights its province, and going to a row pans the map to it, clear of
 * the sheet, and keeps it lit once the rows let go.
 */
export function useProvinceOnMap() {
  const map = useEu4Map();
  const { panToProvince } = useEu4Actions();
  const sheet = useSideBarContainer();
  useEffect(() => {
    const highlight = provinceHighlight(map);
    return () => {
      highlight.hover(null);
      highlight.focus(null);
    };
  }, [map]);
  return useMemo(() => {
    const highlight = provinceHighlight(map);
    return {
      hover: highlight.hover,
      focus: highlight.focus,
      go: (provinceId: number) => {
        highlight.pick(provinceId);
        void panToProvince(provinceId, sheet.containerRef.current?.getBoundingClientRect().width);
      },
    };
  }, [map, panToProvince, sheet]);
}

/** The highlight of the map's province rows, which every table of the map shares. */
export function provinceHighlight(map: MapController) {
  const s = highlightOf(map);
  return {
    hover: (provinceId: number | null) => {
      s.hovered = provinceId;
      applyHighlight(map, s);
    },
    focus: (provinceId: number | null) => {
      s.focused = provinceId;
      applyHighlight(map, s);
    },
    /** Light the province once the rows let go. */
    pick: (provinceId: number) => {
      s.picked = provinceId;
      applyHighlight(map, s);
    },
  };
}

/**
 * The map has one highlight, which province details sets too, so letting go
 * of the rows puts back what was lit before, or the province picked.
 */
type Highlight = {
  hovered: number | null;
  focused: number | null;
  /** The province gone to, until the rows let go to it. */
  picked: number | null;
  /** The map's color index of each province ID, once the worker answers. */
  colorIndex: Uint16Array | null;
  /** What the map shows once the rows let go: as found, or picked. */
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
      picked: null,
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
  const id = s.hovered ?? s.focused;
  const lit = id === null ? null : (colorIndex[id] ?? null);
  // What to put back: the map's highlight when the rows take it, or once
  // another, such as a province picked on the map, changes it.
  if (s.engaged ? map.highlighted !== s.shown : lit !== null || s.picked !== null) {
    s.engaged = true;
    s.rest = map.highlighted;
    s.shown = map.highlighted;
  }
  if (s.picked !== null) {
    s.rest = colorIndex[s.picked];
    s.picked = null;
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
