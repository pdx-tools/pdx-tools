import { useMemo } from "react";
import type { ReactNode } from "react";
import type { PanelHost } from "@/components/panel/host";
import { PanelProvider } from "@/components/panel/PanelProvider";
import type { ActiveProfileIdentity } from "@/wasm/wasm_eu5";
import {
  useEu5Engine,
  useEu5InsetOpen,
  useEu5MapMode,
  useEu5SaveDate,
  useEu5SelectionRevision,
  useEu5SelectionState,
  useEu5TimelineLive,
  useEu5UserSelectionRevision,
} from "../store";
import { useTablesOrError } from "../tables/useTables";
import { useJumpToEntity } from "../useJumpToEntity";
import { PanelMapContext, panelMap } from "./map";
import { SUBJECTS } from "./scope";

const NEEDED = ["countries", "locations", "trade"] as const;

function keyOf(picked: ActiveProfileIdentity) {
  switch (picked.kind) {
    case "country":
      return picked.country.key;
    case "location":
      return picked.location.key;
    case "market":
      return picked.market.key;
  }
}

/**
 * EU5 as the panels see it, and the map and the names for the pages. A save
 * whose tables cannot be read keeps the inset and its path, and the page in it
 * says so.
 */
export function Eu5PanelProvider({ children }: { children: ReactNode }) {
  const engine = useEu5Engine();
  const isOpen = useEu5InsetOpen();
  // A closed inset has no pages, so a save that opens with it reads nothing yet.
  const { tables } = useTablesOrError(...(isOpen ? NEEDED : []));
  const map = useMemo(() => (isOpen && tables ? panelMap(tables) : null), [isOpen, tables]);
  const jumpTo = useJumpToEntity();

  const commands = useMemo((): PanelHost["commands"] => {
    const { commands, trigger } = engine;
    return {
      highlight(subject) {
        const target = subject && map?.target(subject);
        if (target) void commands.highlightMapHoverTarget(target);
        else if (map) void commands.clearMapHoverHighlight();
      },
      narrow(part) {
        if (map) void commands.narrowMap(part && map.land(part.kind, part.rows));
      },
      outline(subject) {
        // The land of the open page stays outlined while the inset is closed.
        if (subject && !map) return;
        void commands.outline((subject && map?.target(subject)) ?? null);
      },
      changeFilter(change, row) {
        const part = map?.countryPart(row);
        if (part) void commands.changeFilter(change, part);
        return part !== undefined;
      },
      jumpTo(subject) {
        const anchor = map?.anchor(subject);
        if (anchor !== undefined) jumpTo(anchor);
      },
      mapView: () => trigger.mapView(),
      returnToView: (view) => void trigger.returnToView(view),
    };
  }, [engine, map, jumpTo]);

  const saveDate = useEu5SaveDate();
  const isLive = useEu5TimelineLive();
  const mapMode = useEu5MapMode();
  const selectionRevision = useEu5SelectionRevision();
  const userSelectionRevision = useEu5UserSelectionRevision();
  const selection = useEu5SelectionState();
  const host = useMemo(
    (): PanelHost => ({
      save: engine,
      saveDate,
      isLive,
      mapMode,
      selectionRevision,
      userSelectionRevision,
      picked: selection?.activeProfile
        ? { kind: selection.activeProfile.kind, key: keyOf(selection.activeProfile) }
        : null,
      scope:
        !selection || selection.isEmpty ? "world" : selection.isPlayers ? "players" : "selection",
      plurals: SUBJECTS,
      commands,
    }),
    [
      engine,
      saveDate,
      isLive,
      mapMode,
      selectionRevision,
      userSelectionRevision,
      selection,
      commands,
    ],
  );
  return (
    <PanelMapContext value={map}>
      <PanelProvider host={host}>{children}</PanelProvider>
    </PanelMapContext>
  );
}
