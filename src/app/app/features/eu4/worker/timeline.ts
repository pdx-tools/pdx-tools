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
  const days = item.days;
  // Wasm-bindgen does not return SharedArrayBuffers so this cast is safe
  const arr = item.data() as Uint8Array<ArrayBuffer>;
  // Political colors double as the country colors, so they come in two parts.
  const political = kind === "political";
  const part = arr.length / (political ? 2 : 3);
  const primary = arr.subarray(0, part);
  const secondary = arr.subarray(part, part * 2);
  const country = political ? primary : arr.subarray(part * 2);
  return transfer({ days, primary, secondary, country }, [arr.buffer]);
}
