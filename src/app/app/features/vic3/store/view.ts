import { isDated } from "../measures";
import type { Figures } from "../figures";
import type { Vic3MapMode, Vic3MapSubject, Vic3Measure, Vic3Save } from "../types";

/** The picked country, and the state in it that is lit in its list */
export interface PickedLand {
  country: number;
  state: number | null;
}

/** What the reader chose. Undo and the next save of the campaign take all of it back. */
export interface View {
  mode: Vic3MapMode;
  /** Where the date bar stands. It keeps its place while a mode without a bar shows. */
  day: number;
  /** Null for the world */
  pick: PickedLand | null;
  /** Null for the first tab */
  tab: string | null;
  /** What the chart of a country shows; null for the measure of the map */
  measure: Vic3Measure | null;
  /** Each chart shows the yearly change, and not the measure itself. */
  isChange: boolean;
  /** The table of all years of a country is open. */
  hasYears: boolean;
}

/** What the map and the panel show: the answer to the last view that was asked for */
export interface Shown {
  day: number;
  /** The figures of all countries on that day */
  figures: Figures;
  hasNeutral: boolean;
  hasBand: boolean;
}

/** The day of the map: only some modes follow the bar. */
export const dayOf = ({ mode, day }: View, save: Vic3Save) =>
  isDated(mode, save) ? day : save.day;

/** The one country that a single player has */
export const ownCountry = ({ players }: Vic3Save): number | null =>
  players.length > 0 && players.every(({ country }) => country === players[0].country)
    ? players[0].country
    : null;

export function openingView(save: Vic3Save): View {
  const own = ownCountry(save);
  return {
    // Without a map the political one would show nothing that GDP does not.
    mode: save.hasMap ? "political" : "gdp",
    day: save.day,
    pick: own === null ? null : { country: own, state: null },
    tab: null,
    measure: null,
    isChange: false,
    hasYears: false,
  };
}

export const subjectOf = (pick: PickedLand): Vic3MapSubject =>
  pick.state === null ? { kind: "country", row: pick.country } : { kind: "state", row: pick.state };

/** What a press at a place picks: its country, and in the picked country its state */
export const subjectAt = (
  { country, state }: { country: number; state: number },
  pick: PickedLand | null,
): Vic3MapSubject =>
  pick?.country === country ? { kind: "state", row: state } : { kind: "country", row: country };

/** The view after a pick. The first country opens on what the map shows. */
export function pickIn(view: View, subject: Vic3MapSubject, save: Vic3Save): View {
  const kept = view.pick ? view : { ...view, tab: null, measure: null };
  if (subject.kind === "country") return { ...kept, pick: { country: subject.row, state: null } };
  const country = save.states.owner[subject.row];
  return { ...kept, pick: { country, state: subject.row }, tab: "States" };
}

/** The part of a view that the next save of the campaign can take, by the ids that saves share */
export interface CarriedView extends Omit<View, "pick"> {
  country: number | null;
  state: number | null;
  /** The bar stood at the end, and goes to the end of the next save. */
  isAtEnd: boolean;
}

export function carryView(view: View, save: Vic3Save): CarriedView {
  const { pick, ...kept } = view;
  return {
    ...kept,
    country: pick && save.countries.id[pick.country],
    state: pick && pick.state !== null ? save.states.id[pick.state] : null,
    isAtEnd: view.day >= save.day,
  };
}

/** A country or a state that is gone, or has another owner now, leaves the view. */
export function restoreView(carried: CarriedView, save: Vic3Save): View {
  const { country, state, isAtEnd, ...kept } = carried;
  const row = country === null ? -1 : save.countries.id.indexOf(country);
  const inside = state === null ? -1 : save.states.id.indexOf(state);
  return {
    ...kept,
    mode: save.hasMap || kept.mode !== "political" ? kept.mode : "gdp",
    day: isAtEnd ? save.day : Math.min(kept.day, save.day),
    pick:
      row < 0 ? null : { country: row, state: save.states.owner[inside] === row ? inside : null },
  };
}
