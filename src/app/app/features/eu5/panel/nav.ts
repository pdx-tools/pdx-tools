import { useMemo } from "react";
import { useOpenPage, usePanelNav } from "@/components/panel/nav";
import type { Page } from "@/components/panel/nav";
import type { FilterSubjectData } from "@/wasm/wasm_eu5";
import { useEu5Engine } from "../store";
import { useJumpToEntity } from "../useJumpToEntity";
import { usePanelMap } from "./map";
import type { LandKind } from "./map";

/** Opens a subject over the page that shows, and brings its land into view. */
export function useOpen() {
  const pushPage = useOpenPage();
  const jumpTo = useJumpToEntity();
  const map = usePanelMap();
  return useMemo(() => {
    const openPage = (page: Page, state?: Record<string, unknown>) => {
      pushPage(page, state);
      const anchor = page.land ? map?.anchor(page.land) : undefined;
      if (anchor !== undefined) jumpTo(anchor);
    };
    const land = (kind: LandKind) => (row: number, state?: Record<string, unknown>) => {
      if (map) openPage(map.page({ kind, row }), state);
    };
    return {
      country: land("country"),
      location: land("location"),
      market: land("market"),
      good(row: number, market?: number) {
        if (!map) return;
        const name = map.goodName(row);
        if (market === undefined)
          return openPage({ subject: { kind: "good", row }, name, land: null });
        const within = map.page({ kind: "market", row: market });
        openPage({
          subject: { kind: "good", row },
          name: `${name}, ${within.name}`,
          land: within.subject,
          within,
        });
      },
    };
  }, [pushPage, jumpTo, map]);
}

export type Open = ReturnType<typeof useOpen>;

/** Takes a part out of the filter, and leaves the land that another part has. */
export function useDropPart() {
  const { commands } = useEu5Engine();
  const { compare } = usePanelNav();
  return (subject: FilterSubjectData) => {
    compare();
    void commands.dropFilterPart(subject);
  };
}
