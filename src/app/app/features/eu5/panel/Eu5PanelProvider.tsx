import { useEffect, useMemo } from "react";
import type { ReactNode } from "react";
import type { PanelCamera, PanelHost, PanelPaint, PanelSelection } from "@/components/panel/host";
import { usePanelNav } from "@/components/panel/nav";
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
import { isLandKind, PanelMapContext, panelMap, usePanelMap } from "./map";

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

  const paint = useMemo((): PanelPaint => {
    const { commands } = engine;
    return {
      highlight(subject) {
        const target = subject && map?.target(subject);
        if (target) void commands.highlightMapHoverTarget(target);
        else if (map) void commands.clearMapHoverHighlight();
      },
      narrow(part) {
        if (!map) return;
        if (!part) void commands.narrowMap(null);
        else if (isLandKind(part.kind))
          void commands.narrowMap(map.land(part.kind, part.rows), part.kind === "location");
      },
    };
  }, [engine, map]);

  const camera = useMemo(
    (): PanelCamera => ({
      mapView: () => engine.trigger.mapView(),
      returnToView: (view) => void engine.trigger.returnToView(view),
    }),
    [engine],
  );

  const revision = useEu5UserSelectionRevision();
  const landRevision = useEu5SelectionRevision();
  const state = useEu5SelectionState();
  const isEmpty = state?.isEmpty ?? true;
  const isPlayers = !isEmpty && state?.isPlayers === true;
  const activeProfile = state?.activeProfile;
  const selection = useMemo((): PanelSelection => {
    const change = (by: "replace" | "add" | "remove", row: number) => {
      const part = map?.countryPart(row);
      if (part) void engine.commands.changeFilter(by, part);
      return part !== undefined;
    };
    return {
      revision,
      landRevision,
      picked: activeProfile ? { kind: activeProfile.kind, key: keyOf(activeProfile) } : null,
      countries: {
        isEmpty: isEmpty || isPlayers,
        // The players are all there already, so the first country leaves them.
        add: (row) => change(isPlayers ? "replace" : "add", row),
        remove: (row) => change("remove", row),
      },
    };
  }, [engine, map, revision, landRevision, activeProfile, isEmpty, isPlayers]);

  const mapMode = useEu5MapMode();
  const saveDate = useEu5SaveDate();
  const isLive = useEu5TimelineLive();
  const host = useMemo(
    (): PanelHost => ({
      save: engine,
      root: { kind: mapMode, key: isPlayers ? "players" : undefined },
      selection,
      figuresDate: isLive ? undefined : saveDate,
      paint,
      camera,
    }),
    [engine, mapMode, isPlayers, selection, isLive, saveDate, paint, camera],
  );
  return (
    <PanelMapContext value={map}>
      <PanelProvider host={host}>
        <PageOutline />
        {children}
      </PanelProvider>
    </PanelMapContext>
  );
}

/** Outlines the land of the opened page on the map. */
function PageOutline() {
  const { commands } = useEu5Engine();
  const map = usePanelMap();
  const land = usePanelNav().path.at(-1)?.land ?? null;
  useEffect(() => {
    // The land of the open page stays outlined while the inset is closed.
    if (land && !map) return;
    void commands.outline((land && map?.target(land)) ?? null);
  }, [commands, map, land]);
  return null;
}
