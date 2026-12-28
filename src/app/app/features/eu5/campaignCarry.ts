import type { LastingFilter, MapMode } from "@/wasm/wasm_eu5";
import type { MapViewport } from "@pdx.tools/timelapse";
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

/** The part of it that the game worker shows */
export type CarriedView = Pick<
  Eu5Carry,
  "inspection" | "mapMode" | "filter" | "focusedLocation"
> & {
  /** The view was seen in this save, so its focus is good on any date. */
  isSameSave?: boolean;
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
