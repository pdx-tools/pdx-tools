import { expect, test } from "vitest";
import { dayNumber } from "@/features/timeline/date";
import { landByYear } from "./ownership";
import { NONE, UNKNOWN } from "./types";

const start = dayNumber({ year: 1337, month: 4, day: 1 });
const on = (year: number, month: number, day: number) => dayNumber({ year, month, day });

/** Location, day and owner of each entry, in the order of the table */
const ownership = (entries: [number, number, number][]) => ({
  location: Uint32Array.from(entries, ([location]) => location),
  day: Uint32Array.from(entries, ([, day]) => day),
  owner: Uint32Array.from(entries, ([, , owner]) => owner),
});

test("counts each country's land on the first day of each year", () => {
  const land = landByYear(
    ownership([
      // Taken on the first day of a year, and lost a day after that of another
      [4, start, 0],
      [4, on(1339, 1, 1), 1],
      [4, on(1340, 1, 2), 0],
      // Held twice within one year, so no first day saw it
      [7, start, 1],
      [7, on(1338, 3, 1), 0],
      [7, on(1338, 9, 1), 1],
      // Empty at the start, then of a country that is gone, then of nobody
      [9, on(1338, 6, 1), 0],
      [9, on(1339, 6, 1), UNKNOWN],
      [9, on(1340, 6, 1), NONE],
    ]),
    2,
    start,
    1341,
  )!;
  expect(land(1, 1336)).toBeNull();
  const years = [1337, 1338, 1339, 1340, 1341];
  expect(years.map((year) => land(0, year))).toEqual([1, 1, 1, 0, 1]);
  expect(years.map((year) => land(1, year))).toEqual([1, 1, 2, 2, 1]);
});

test("gives no counts where a change of owner has no date", () => {
  const undated = ownership([
    [4, start, 0],
    [4, NONE, 1],
  ]);
  expect(landByYear(undated, 2, start, 1341)).toBeNull();
});
