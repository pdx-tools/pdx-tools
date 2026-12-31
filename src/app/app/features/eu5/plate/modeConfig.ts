import type { MapMode } from "@/wasm/wasm_eu5";
import type { Form } from "@/components/panel/forms";

export type ModeConfig = {
  label: string;
  /** How a location's figure reads. Political and Religion paint no figure. */
  form?: Form;
};

export const MAP_MODES = {
  political: { label: "Political" },
  religion: { label: "Religion" },
  markets: { label: "Markets", form: "percent" },
  development: { label: "Development", form: "amount" },
  control: { label: "Control", form: "percent" },
  stateEfficacy: { label: "Effective Development", form: "amount" },
  wealth: { label: "Wealth", form: "amount" },
  unrealizedTaxBase: { label: "Tax Base Gap", form: "amount" },
  population: { label: "Population", form: "people" },
  populationGrowth: { label: "Population Growth", form: "rate" },
  buildingLevels: { label: "Building Levels", form: "count" },
  rgoLevel: { label: "RGO Level", form: "count" },
} as const satisfies Record<MapMode, ModeConfig>;

/** Every map mode in the menu's order, like beside like: who holds land, what it is worth, who lives and works there. */
export const MAP_MODE_GROUPS: readonly (readonly MapMode[])[] = [
  ["political", "religion", "markets"],
  ["development", "control", "stateEfficacy"],
  ["wealth", "unrealizedTaxBase"],
  ["population", "populationGrowth"],
  ["buildingLevels", "rgoLevel"],
];

/** A map mode in the name of a file: "tax-base-gap" */
export const modeFileName = (mode: MapMode) =>
  MAP_MODES[mode].label.toLowerCase().replaceAll(" ", "-");
