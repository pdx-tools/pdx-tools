import type { LastingFilter, MapMode } from "@/wasm/wasm_eu5";
import type { MapViewport } from "@pdx.tools/timelapse";
import type { AppEngine } from "./ui-engine";
import type { Eu5Store } from "./store/eu5Store";
import type { LocationClickChangeEvent } from "@/features/map/map-module";

/** What the next EU5 save of the campaign keeps of the view. */
export type Eu5Carry = {
  /** A click on a snapshot, to apply after the save of the snapshot loads. */
  inspection?: { click: LocationClickChangeEvent };
  mapMode: MapMode;
  viewport: MapViewport["viewport"] | null;
  insetOpen: boolean;
  /** The names on the map show */
  mapNames: boolean;
  filter: LastingFilter;
  /** Kept only when the next save has it in the filter. */
  focusedLocation: number | null;
};

export async function captureEu5Carry(store: Eu5Store): Promise<Eu5Carry> {
  const state = store.getState();
  const { appState, engine } = state;
  return {
    mapMode: appState.currentMapMode,
    viewport: appState.mapViewport?.viewport ?? null,
    insetOpen: state.insetOpen,
    mapNames: appState.mapNamesVisible,
    filter: await engine.trigger.getLastingFilter(),
    focusedLocation: appState.selectionState?.focusedLocation ?? null,
  };
}

/**
 * Bring the view of the previous save into this one, before the player
 * sees it. A country or market that is gone from this save leaves the filter.
 */
export async function applyEu5Carry(engine: AppEngine, carry: Eu5Carry): Promise<void> {
  engine.trigger.setMapNamesVisible(carry.mapNames);
  await engine.trigger.restoreCampaignView(carry);
  // The camera comes last, so that nothing above moves it.
  if (carry.viewport !== null) await engine.trigger.fitWorldRect(carry.viewport);
}
