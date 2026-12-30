import { useEffect, useMemo } from "react";
import type { MapController } from "@pdx.tools/map";
import { coveredWidth, useSideBarContainer } from "../components/SideBarContainer";
import { useEu4Actions, useEu4Map } from "../store";
import { getEu4Worker } from "../worker";
import { captureException } from "@/lib/captureException";

/**
 * Provinces on the map: the ones with the pointer, else the ones with keyboard
 * focus, else the ones picked in a list, else the province picked on the map,
 * are lit, and going to one pans the map to it, clear of the sheet.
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
      highlight.pick(null);
    },
    [highlight],
  );
  return useMemo(
    () => ({
      hover: highlight.hover,
      focus: highlight.focus,
      pick: highlight.pick,
      go: (provinces: number | readonly number[]) =>
        void (async () => {
          await sheet.fold?.();
          await panToProvince(provinces, coveredWidth(sheet));
        })(),
    }),
    [highlight, panToProvince, sheet],
  );
}

/** A button's props that light provinces on the map and go to them when pressed. */
export const mapLink = (onMap: ReturnType<typeof useProvinceOnMap>, provinces: number[]) => ({
  className:
    "cursor-pointer underline decoration-dotted underline-offset-2 hover:decoration-solid focus-visible:outline-2 focus-visible:outline-sky-600",
  onMouseEnter: () => onMap.hover(provinces),
  onMouseLeave: () => onMap.hover(null),
  onFocus: () => onMap.focus(provinces),
  onBlur: () => onMap.focus(null),
  onClick: () => onMap.go(provinces),
});

/**
 * A user of the highlight that every province list of the map shares. It
 * lets go of only what it holds, so one that unmounts, as a scrolled row
 * does, leaves the others' provinces lit.
 */
export function provinceHighlight(map: MapController) {
  const s = highlightOf(map);
  const owner = {};
  const held = (provinces: number | readonly number[]) => ({
    ids: typeof provinces === "number" ? [provinces] : provinces,
    owner,
  });
  return {
    hover: (provinces: Provinces) => {
      if (provinces === null && s.hovered?.owner !== owner) return;
      s.hovered = provinces === null ? null : held(provinces);
      applyHighlight(map, s);
    },
    focus: (provinces: Provinces) => {
      // A click focuses too, but only keyboard focus lights, so a clicked row lets go with the pointer
      const keyboard = globalThis.document?.activeElement?.matches(":focus-visible") !== false;
      if (provinces !== null && keyboard) {
        s.focused = held(provinces);
      } else if (s.focused?.owner === owner) {
        s.focused = null;
      } else {
        return;
      }
      applyHighlight(map, s);
    },
    /** Keep provinces lit while the pointer is elsewhere, as on the map. */
    pick: (provinces: Provinces) => {
      if (provinces === null && s.picked?.owner !== owner) return;
      s.picked = provinces === null ? null : held(provinces);
      applyHighlight(map, s);
    },
  };
}

/** Light the province picked on the map, by its color index, when no list holds the highlight. */
export function selectProvince(map: MapController, colorIndex: number | null) {
  const s = highlightOf(map);
  s.selected = colorIndex;
  applyHighlight(map, s);
}

type Provinces = number | readonly number[] | null;
type Held = { ids: readonly number[]; owner: object };

type Highlight = {
  hovered: Held | null;
  focused: Held | null;
  picked: Held | null;
  /** The color index of the province picked on the map */
  selected: number | null;
  /** The map's color index of each province ID, once the worker answers. */
  colorIndex: Uint16Array | null;
  loading: boolean;
  /** The color indices last sent to the map, joined */
  sent: string;
};

const highlights = new WeakMap<MapController, Highlight>();

function highlightOf(map: MapController) {
  let s = highlights.get(map);
  if (!s) {
    s = {
      hovered: null,
      focused: null,
      picked: null,
      selected: null,
      colorIndex: null,
      loading: false,
      sent: "",
    };
    highlights.set(map, s);
  }
  return s;
}

/** Send the map what should be lit now. The map's calls run in order, so the last one wins. */
function applyHighlight(map: MapController, s: Highlight) {
  const held = (s.hovered ?? s.focused ?? s.picked)?.ids;
  const colorIndex = s.colorIndex;
  if (held && !colorIndex) {
    if (s.loading) return;
    s.loading = true;
    // A failure is asked again at the next change.
    void getEu4Worker()
      .eu4GetProvinceIdToColorIndex()
      .then((x) => {
        s.colorIndex = x;
        applyHighlight(map, s);
      }, captureException)
      .finally(() => (s.loading = false));
    return;
  }
  const lit =
    held && colorIndex
      ? held.flatMap((id) => colorIndex[id] ?? [])
      : s.selected === null
        ? []
        : [s.selected];
  if (lit.join() === s.sent) return;
  s.sent = lit.join();
  const done =
    lit.length === 0 ? map.unhighlightProvince() : map.highlightProvince({ colorIndices: lit });
  void Promise.resolve(done).catch(captureException);
}
