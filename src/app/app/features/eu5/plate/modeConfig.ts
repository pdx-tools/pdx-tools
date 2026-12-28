import type { MapMode } from "@/wasm/wasm_eu5";

export type ModeConfig = {
  label: string;
  /** The inset's heading for the lens, where it differs from the label. */
  title?: string;
};

/** Every map mode, in the menu's order. */
export const MAP_MODES: Record<MapMode, ModeConfig> = {
  political: { label: "Political", title: "Great powers" },
  control: { label: "Control" },
  religion: { label: "Religion" },
  markets: { label: "Markets" },
  development: { label: "Development" },
  wealth: { label: "Wealth" },
  unrealizedTaxBase: { label: "Tax Base Gap" },
  rgoLevel: { label: "RGO Level" },
  buildingLevels: { label: "Building Levels" },
  population: { label: "Population" },
  populationGrowth: { label: "Population Growth" },
  stateEfficacy: { label: "Effective Development" },
};

/** The map modes in the menu's order. */
export const MAP_MODE_ORDER = Object.keys(MAP_MODES) as MapMode[];
