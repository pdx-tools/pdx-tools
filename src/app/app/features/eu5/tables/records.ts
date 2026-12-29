import type { Tables } from "./types";

/** The year in which every campaign begins */
export const GAME_START = 1337;

type Years = Pick<Tables["records"], "offsets" | "lastYear">;
/** The figures that the save records of each country on the first day of a year */
type Recorded = "people" | "taxBase";

const firstYear = ({ offsets, lastYear }: Years, row: number) =>
  lastYear[row] - (offsets[row + 1] - offsets[row]) + 1;

/**
 * The years from the first to the last sample of any of these countries. Some records
 * have one sample more than the campaign has years.
 */
export function recordedYears(records: Years, rows: readonly number[]): number[] {
  const known = rows.filter((row) => records.offsets[row] < records.offsets[row + 1]);
  const first = Math.max(GAME_START, Math.min(...known.map((row) => firstYear(records, row))));
  const last = Math.max(...known.map((row) => records.lastYear[row]));
  return known.length === 0 ? [] : Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

/** A country's figure in a year. Null where its record has none, and for a zero, which is a year without land. */
export function recordIn<F extends Recorded>(
  records: Years & Pick<Tables["records"], F>,
  figure: F,
  row: number,
  year: number,
): number | null {
  if (year < firstYear(records, row) || year > records.lastYear[row]) return null;
  return records[figure][records.offsets[row + 1] - 1 - (records.lastYear[row] - year)] || null;
}

/**
 * How a country's figure changed between two years. Both ends are of the record,
 * since its last sample can differ from the figure today. Null without one of them.
 */
export function recordChange<F extends Recorded>(
  records: Years & Pick<Tables["records"], F>,
  figure: F,
  row: number,
  from: number,
  to: number,
): { before: number; by: number; ratio: number } | null {
  const before = recordIn(records, figure, row, from);
  const after = recordIn(records, figure, row, to);
  if (before === null || after === null) return null;
  return { before, by: after - before, ratio: after / before - 1 };
}
