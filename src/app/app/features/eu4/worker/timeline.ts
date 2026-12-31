import { transfer } from "comlink";
import { wasm } from "./common";
import type { TimelineData, TimelineKind } from "@/wasm/wasm_eu4";

/** RGBA for each province, in color index order */
export type MapColors = {
  primary: Uint8Array<ArrayBuffer>;
  /** The stripes, or the primary color for none */
  secondary: Uint8Array<ArrayBuffer>;
  /** The color of the owner */
  country: Uint8Array<ArrayBuffer>;
};

/** `days` is where the cursor landed after it clamped the request to the timeline. */
export type MapTimelapseItem = MapColors & { days: number };

/** With two layers, the primary colors are also the country colors. */
export function splitMapColors(colors: Uint8Array, layers: number): MapColors {
  // Wasm-bindgen does not return SharedArrayBuffers so this cast is safe
  const data = colors as Uint8Array<ArrayBuffer>;
  const size = data.length / layers;
  const primary = data.subarray(0, size);
  const secondary = data.subarray(size, size * 2);
  const country = layers === 3 ? data.subarray(size * 2) : primary;
  return transfer({ primary, secondary, country }, [data.buffer]);
}

export function eu4GetTimeline(kind: TimelineKind): TimelineData {
  return wasm.save.get_timeline(kind);
}

export function eu4TimelineAdvance(kind: TimelineKind, day: number): MapTimelapseItem {
  const item = wasm.save.timeline_advance(kind, day);
  const { days, layers } = item;
  const colors = splitMapColors(item.data(), layers);
  return transfer({ days, ...colors }, [colors.primary.buffer]);
}
