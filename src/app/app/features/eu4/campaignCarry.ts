import type { MapViewport } from "@pdx.tools/timelapse";
import type { Eu4Store } from "./store/eu4Store";

type Eu4State = ReturnType<Eu4Store["getState"]>;

/** View state preserved across campaign saves. */
export type Eu4Carry = {
  mapMode: Eu4State["mapMode"];
  /** Restore a country selection only if its tag remains available. */
  selectedTag: string;
  countryDrawerVisible: boolean;
  countryFilter: Eu4State["countryFilter"];
  charts: Eu4State["charts"];
  campaignSheet: Eu4State["campaignSheet"];
  /** The overview's lens and reference, its pinned nation too */
  health: Eu4State["health"];
  /** The part of the world in view */
  viewport: MapViewport["viewport"] | null;
};

export async function captureEu4Carry(store: Eu4Store): Promise<Eu4Carry> {
  const state = store.getState();
  return {
    // The next save opens on its own date, not on the day that replaced a mode.
    mapMode: state.modeBeforeDay ?? state.mapMode,
    selectedTag: state.selectedTag,
    countryDrawerVisible: state.countryDrawerVisible,
    countryFilter: state.countryFilter,
    charts: state.charts,
    campaignSheet: state.campaignSheet,
    health: state.health,
    viewport: state.map.viewport?.viewport ?? null,
  };
}
