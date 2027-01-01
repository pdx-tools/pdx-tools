import { DAYS_PER_YEAR, startOfYear, yearOf } from "@/lib/gameDate";
import { changeOf, hasHistory, MEASURES, ofEachMeasure } from "./measures";
import type { Vic3Measure, Vic3Save } from "./types";

/** A mean compares only countries with at least this many people. */
export const PEOPLE_FOR_MEAN = 1_000_000;

/** Each measure of all countries, one day after another. NaN is a figure that the save lacks. */
export type DayFigures = Record<Vic3Measure, Float64Array>;

/** With the people of all countries, as the game last counted them */
export type YearFigures = DayFigures & { people: Float64Array };

/** A measure of all countries at the start of the game and on a day */
export interface MeasureFigures {
  start: Float64Array;
  now: Float64Array;
  change: Float64Array;
  /** On the day, from 1. 0 for a country that does not take part in the ranks */
  rank: Uint32Array;
  /** The number of countries with a rank */
  ranked: number;
  /** So few of the compared countries are on record that a place among them says little. */
  isPartial: boolean;
}
export type Figures = Record<Vic3Measure, MeasureFigures>;

/** 1 + the number of larger values, and 0 for a row that is not compared or has no value */
export function ranksOf(values: ArrayLike<number>, isCompared: (row: number) => boolean) {
  const sorted = Array.from(values)
    .filter((value, row) => isCompared(row) && !Number.isNaN(value))
    .sort((a, b) => b - a);
  const places = new Map<number, number>();
  sorted.forEach((value, i) => places.has(value) || places.set(value, i + 1));
  const place = (value: number, row: number) => (isCompared(row) ? (places.get(value) ?? 0) : 0);
  return { rank: Uint32Array.from(values, place), ranked: sorted.length };
}

/**
 * The figures of all countries, with ranks among those with a GDP that day, or among all in a save
 * without any GDP. `people` of the day tell which of them a mean compares.
 */
export function figuresOf(days: DayFigures, people: Float64Array): Figures {
  const n = people.length;
  const gdp = days.gdp.subarray(n);
  const hasNoGdp = gdp.every(Number.isNaN);
  return ofEachMeasure((measure) => {
    const [start, now] = [days[measure].slice(0, n), days[measure].slice(n)];
    const isCompared = (row: number) =>
      (hasNoGdp || !Number.isNaN(gdp[row])) &&
      (!MEASURES[measure].isMean || people[row] >= PEOPLE_FOR_MEAN);
    const { rank, ranked } = ranksOf(now, isCompared);
    const compared = people.reduce((count, _, row) => count + Number(isCompared(row)), 0);
    return {
      start,
      now,
      change: start.map((value, row) => changeOf(measure, value, now[row])),
      rank,
      ranked,
      isPartial: ranked < compared * 0.9,
    };
  });
}

/** All measures at the start of the game, on each 1 January after it and on the day of the save */
export interface Years {
  /** Oldest first */
  days: readonly number[];
  value: (measure: Vic3Measure, country: number, at: number) => number;
  people: (country: number, at: number) => number;
  /** Over the 365 days before. NaN in the first year too, which has no figure from before it */
  change: (measure: Vic3Measure, country: number, at: number) => number;
}

export async function readYears(
  save: Vic3Save,
  getFigures: (days: number[]) => Promise<YearFigures>,
): Promise<Years> {
  const { startDay, day: end } = save;
  const days = [startDay];
  for (let year = yearOf(startDay) + 1; startOfYear(year) < end; year++)
    days.push(startOfYear(year));
  // The last entry is only what the save's day is compared with.
  if (hasHistory(save)) days.push(end, end - DAYS_PER_YEAR);
  const figures = await getFigures(days);
  if (hasHistory(save)) days.pop();
  const place = (country: number, at: number) => at * save.countries.id.length + country;
  const value = (measure: Vic3Measure, country: number, at: number) =>
    figures[measure][place(country, at)];
  return {
    days,
    value,
    people: (country, at) => figures.people[place(country, at)],
    change: (measure, country, at) => {
      if (days[at] - DAYS_PER_YEAR < startDay) return NaN;
      const before = at === days.length - 1 ? days.length : at - 1;
      return changeOf(measure, value(measure, country, before), value(measure, country, at));
    },
  };
}

/**
 * What a chart draws of a country beside the picked one. A record of most dates since its start is
 * a line. Of any other the last value is left, since the scattered pieces of several say nothing.
 */
export function steadyRecord(values: readonly (number | null)[]): (number | null)[] {
  const isKnown = (i: number) => (values[i] ?? null) !== null;
  const isRecord = values.filter((_, i) => isKnown(i)).length > values.length / 2;
  const isInRun = (i: number) =>
    [i - 2, i - 1, i].some((from) => isKnown(from) && isKnown(from + 1) && isKnown(from + 2));
  return values.map((value, i) =>
    i === values.length - 1 || (isRecord && isInRun(i)) ? value : null,
  );
}
