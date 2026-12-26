import { useEffect, useMemo } from "react";
import type { ReactNode } from "react";
import { useEu5Engine, useEu5InsetOpen } from "../store";
import { useTablesOrError } from "../tables/useTables";
import { PanelMapContext, panelMap } from "./map";
import { followSet } from "./set";

const NEEDED = ["countries", "locations", "trade"] as const;

/**
 * The map and the names for the pages in it, and the way of their set to the
 * map. A save whose tables cannot be read keeps the inset and its path, and the
 * page in it says so.
 */
export function PanelMapProvider({ children }: { children: ReactNode }) {
  const { commands } = useEu5Engine();
  const isOpen = useEu5InsetOpen();
  // A closed inset has no pages, so a save that opens with it reads nothing yet.
  const { tables } = useTablesOrError(...(isOpen ? NEEDED : []));
  const map = useMemo(
    () => (isOpen && tables ? panelMap(tables, commands.narrowMap) : null),
    [isOpen, tables, commands],
  );
  useEffect(() => {
    if (!map) return;
    return followSet(map, (target) => {
      if (target) void commands.highlightMapHoverTarget(target);
      else void commands.clearMapHoverHighlight();
    });
  }, [map, commands]);
  return <PanelMapContext value={map}>{children}</PanelMapContext>;
}
