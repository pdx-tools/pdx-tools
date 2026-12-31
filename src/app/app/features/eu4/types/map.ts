import type { CountryMatcher } from "@/features/eu4/types/models";
export type { MapQuickTipPayload as QuickTipPayload } from "@/wasm/wasm_eu4";

export const mapModes = ["political", "religion", "development", "battles", "technology"] as const;
export type MapMode = (typeof mapModes)[number];

export interface MapPayload {
  kind: MapMode;
  date: number | undefined;
  paintSubjectInOverlordHue: boolean;
  tagFilter: CountryMatcher;
}
