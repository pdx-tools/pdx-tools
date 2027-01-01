import type { View } from "@/wasm/wasm_eu5";
import type { MapViewport } from "@pdx.tools/timelapse";
import type { Eu5Store } from "./store/eu5Store";
import type { LocationClickChangeEvent } from "@/features/map/map-module";

/** What the next EU5 save of the campaign keeps of the view. */
export type Eu5Carry = {
  /** A click on a snapshot, to apply after the save of the snapshot loads. */
  inspection?: { click: LocationClickChangeEvent };
  view: View;
  viewport: MapViewport["viewport"] | null;
  insetOpen: boolean;
  /** The names on the map show */
  mapNames: boolean;
};

export function captureEu5Carry(store: Eu5Store): Eu5Carry {
  const { appState, insetOpen } = store.getState();
  const { paint, selectionState, mapViewport, mapNamesVisible } = appState;
  return {
    view: {
      paint,
      // Another save opens on its own date.
      date: undefined,
      filter: selectionState?.filter ?? [],
      focus: selectionState?.focusedLocation,
    },
    viewport: mapViewport?.viewport ?? null,
    insetOpen,
    mapNames: mapNamesVisible,
  };
}
