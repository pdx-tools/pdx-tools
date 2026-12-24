import { transfer } from "comlink";
import { wasm } from "./common";
import type { TimelineData, TimelineKind } from "@/wasm/wasm_eu4";

/**
 * The province colors for one timeline date, split into the textures the
 * map uploads. `days` is where the cursor landed after it clamped the
 * request to the timeline.
 */
export type MapTimelapseItem = {
  days: number;
  primary: Uint8Array;
  secondary: Uint8Array;
  country: Uint8Array;
};

export function eu4GetTimeline(kind: TimelineKind): TimelineData {
  return wasm.save.get_timeline(kind);
}

export function eu4TimelineAdvance(kind: TimelineKind, day: number): MapTimelapseItem {
  const item = wasm.save.timeline_advance(kind, day);
  const { days, layers } = item;
  // Wasm-bindgen does not return SharedArrayBuffers so this cast is safe
  const arr = item.data() as Uint8Array<ArrayBuffer>;
  const size = arr.length / layers;
  const primary = arr.subarray(0, size);
  const secondary = arr.subarray(size, size * 2);
  // With two layers, the primary colors are also the country colors.
  const country = layers === 3 ? arr.subarray(size * 2) : primary;
  return transfer({ days, primary, secondary, country }, [arr.buffer]);
}
