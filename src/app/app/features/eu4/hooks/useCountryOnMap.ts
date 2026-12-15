import { useEffect, useMemo } from "react";
import { useSideBarContainer } from "../components/SideBarContainer";
import { useEu4Actions, useEu4Map, useEu4SaveKey } from "../store";
import { getEu4Worker } from "../worker";
import { captureException } from "@/lib/captureException";
import { provinceHighlight } from "./useProvinceOnMap";

/**
 * Countries on the map: the one with the pointer, else the one with keyboard
 * focus, has its provinces lit, and going to one pans the map to it, clear
 * of the sheet.
 */
export function useCountryOnMap() {
  const map = useEu4Map();
  const saveKey = useEu4SaveKey();
  const { panToTag } = useEu4Actions();
  // The provider's value is new on each render; its ref is not
  const { containerRef } = useSideBarContainer();
  const highlight = useMemo(() => provinceHighlight(map), [map]);

  const api = useMemo(() => {
    // The provinces of each country asked for, by save: a new save asks again
    const owned = new Map<string, Promise<number[]>>();
    const provinces = (tag: string) => {
      const key = `${saveKey}:${tag}`;
      let ids = owned.get(key);
      if (!ids) {
        ids = getEu4Worker().eu4OwnedProvinces(tag);
        owned.set(key, ids);
      }
      return ids;
    };
    // The country each kind of light waits on: an answer for another is stale
    const asked = { hover: null as string | null, focus: null as string | null };
    const light = (kind: "hover" | "focus") => (tag: string | null) => {
      asked[kind] = tag;
      if (tag === null) return highlight[kind](null);
      provinces(tag).then((ids) => asked[kind] === tag && highlight[kind](ids), captureException);
    };
    return {
      hover: light("hover"),
      focus: light("focus"),
      /** Turn the lights off, and drop the answers still on their way */
      off: () => {
        light("hover")(null);
        light("focus")(null);
      },
      /** Pan to a country, `offset` pixels clear of the left, else clear of the sheet */
      go: (tag: string, offset?: number) =>
        void panToTag(tag, offset ?? containerRef.current?.getBoundingClientRect().width),
    };
  }, [highlight, panToTag, containerRef, saveKey]);
  useEffect(() => api.off, [api]);
  return api;
}
