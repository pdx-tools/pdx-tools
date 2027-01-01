import { figure, tick } from "@/components/panel/forms";
import type { Form } from "@/components/panel/forms";
import type { Vic3Scale } from "@/wasm/wasm_vic3";
import type { ColoredMode, Vic3MapMode, Vic3Measure, Vic3Save } from "./types";

interface MeasureEntry {
  label: string;
  /** In a table */
  form: Form;
  /** Alone, as on an axis or at the pointer */
  alone: Form;
  /**
   * From one date to another: by a percentage, or by the difference of the two figures. With
   * `digits`, the difference is that of the figures rounded to so many decimals, as `form` prints
   * them, or 7.4 to 9.6 could read +2.3.
   */
  change: "growth" | { form: Form; digits?: number };
  /** Compared only among countries of 1M people or more, or tiny ones would fill each list */
  isMean: boolean;
  /** Half is as far as double in its chart, for figures that grow by a factor. */
  isLog: boolean;
  /** Its column in the CSV file, and what a figure is multiplied with there */
  csv: { name: string; times?: number };
}

/**
 * The one list of what is measured of a country over time. An entry gives a measure its row in
 * Standing, its chart with the countries next to it, its yearly change, its column in the table of
 * years and two in the CSV file. Where the save has it is told by `Measure` in vic3app.
 */
export const MEASURES: Record<Vic3Measure, MeasureEntry> = {
  gdp: {
    label: "GDP",
    form: "count",
    alone: "pounds",
    change: "growth",
    isMean: false,
    isLog: true,
    csv: { name: "gdp", times: 1e-6 },
  },
  prestige: {
    label: "Prestige",
    form: "count",
    alone: "count",
    change: "growth",
    isMean: false,
    isLog: true,
    csv: { name: "prestige" },
  },
  gdpPerHead: {
    label: "GDP per head",
    form: "price",
    alone: "poundPrice",
    change: "growth",
    isMean: true,
    isLog: false,
    csv: { name: "gdpc", times: 1e5 },
  },
  standardOfLiving: {
    label: "Standard of living",
    form: "amount",
    alone: "amount",
    change: { form: "amount", digits: 1 },
    isMean: true,
    isLog: false,
    csv: { name: "sol" },
  },
  literacy: {
    label: "Literacy",
    form: "percent",
    alone: "percent",
    change: { form: "points", digits: 3 },
    isMean: true,
    isLog: false,
    csv: { name: "literacy" },
  },
};

export const MEASURE_LIST = Object.keys(MEASURES) as Vic3Measure[];

export const ofEachMeasure = <T>(of: (measure: Vic3Measure) => T) =>
  Object.fromEntries(MEASURE_LIST.map((measure) => [measure, of(measure)])) as Record<
    Vic3Measure,
    T
  >;

/** How the change of a measure reads */
export const changeForm = (measure: Vic3Measure): Form => {
  const { change } = MEASURES[measure];
  return change === "growth" ? change : change.form;
};

/** The change of a measure between two figures; NaN where the save lacks one of them */
export function changeOf(measure: Vic3Measure, from: number, to: number): number {
  const { change } = MEASURES[measure];
  if (change === "growth") return from > 0 ? to / from - 1 : NaN;
  if (change.digits === undefined) return to - from;
  const unit = 10 ** change.digits;
  return (Math.round(to * unit) - Math.round(from * unit)) / unit;
}

export const MODE_LABELS: Record<Vic3MapMode, string> = {
  political: "Political",
  gdp: MEASURES.gdp.label,
  standardOfLiving: MEASURES.standardOfLiving.label,
  literacy: MEASURES.literacy.label,
};

/** The political map comes with the GDP of the countries. */
export const measureOf = (mode: Vic3MapMode): Vic3Measure => (mode === "political" ? "gdp" : mode);

/** A save of the first day has no time to go over, and no chart. */
export const hasHistory = ({ day, startDay }: Vic3Save) => day > startDay;

/** Modes with a record since the start of the game. The others know the save's date only. */
export const isDated = (mode: Vic3MapMode, save: Vic3Save) =>
  (mode === "gdp" || mode === "literacy") && hasHistory(save);

/** The three labels under the colors of a mode. Land past an end of an open scale has its color. */
export function scaleLabels(
  mode: ColoredMode,
  { from, middle, to }: Vic3Scale,
): [string, string, string] {
  const { alone } = MEASURES[mode];
  if (alone === "percent") return [tick(from, alone), tick(middle, alone), tick(to, alone)];
  return [`≤ ${tick(from, alone)}`, figure(middle, alone), `≥ ${tick(to, alone)}`];
}
