import { expect, test } from "vitest";
import { dayNumber } from "@/lib/gameDate";
import { yearsCsv } from "./csv";
import { figuresOf, readYears, steadyRecord } from "./figures";
import type { YearFigures } from "./figures";
import { ofEachMeasure } from "./measures";
import type { Vic3Measure, Vic3Save } from "./types";

const [START, YEAR_1837, YEAR_1838, END] = [
  { year: 1836, month: 1, day: 1 },
  { year: 1837, month: 1, day: 1 },
  { year: 1838, month: 1, day: 1 },
  { year: 1838, month: 7, day: 2 },
].map(dayNumber);

const save = {
  startDay: START,
  day: END,
  countries: { id: [1, 2], tag: ["FRA", "TUS"], name: ["France", "Tuscany, Grand Duchy"] },
} as unknown as Vic3Save;

/**
 * France for each day that is asked for, and Tuscany with a GDP of 0 in the last year, and with its
 * people and its literacy from 1838 on
 */
const record =
  (figures: Partial<Record<Vic3Measure, (day: number) => number>>) =>
  async (days: readonly number[]): Promise<YearFigures> => ({
    ...ofEachMeasure((measure) =>
      Float64Array.from(
        days.flatMap((day) => [
          figures[measure]?.(day) ?? NaN,
          { gdp: day > YEAR_1838 ? 0 : NaN, literacy: day >= YEAR_1838 ? 0.25 : NaN }[
            measure as string
          ] ?? NaN,
        ]),
      ),
    ),
    people: Float64Array.from(
      days.flatMap((day) => [day === END ? 38e6 : NaN, day >= YEAR_1838 ? 8e5 : NaN]),
    ),
  });

const getFigures = record({
  gdp: (day) => 10e6 + (day - START) * 1e4,
  // The people were counted at the end only.
  gdpPerHead: (day) => (day === END ? 0.5 : NaN),
  // Reads 7.4 and 9.6
  standardOfLiving: (day) => (day > YEAR_1837 ? 9.55 : 7.44),
});

test("a year changes only from a figure on record 365 days before", async () => {
  const { days, change } = await readYears(save, getFigures);
  expect(days).toEqual([START, YEAR_1837, YEAR_1838, END]);
  const changes = (measure: Vic3Measure, country = 0) =>
    days.map((_, at) => change(measure, country, at));
  expect(changes("gdp")).toEqual([
    NaN,
    expect.closeTo(0.365),
    expect.closeTo(3.65 / 13.65),
    expect.closeTo(3.65 / (10 + (END - 365 - START) / 100)),
  ]);
  expect(changes("standardOfLiving").slice(1)).toEqual([0, 2.2, 0]);
  expect(changes("gdpPerHead")).toEqual([NaN, NaN, NaN, NaN]);
  expect(changes("gdp", 1)).toEqual([NaN, NaN, NaN, NaN]);
});

test("the CSV has the first columns in the units that they always had, and no zero for a gap", async () => {
  const lines = yearsCsv(save, await readYears(save, getFigures)).split("\n");
  expect(lines[0]).toBe(
    "country,date,gdp,sol,pop,gdpc,gdpGrowth,gdpcGrowth,prestige,prestigeGrowth,solGrowth,literacy,literacyGrowth,name",
  );
  expect(lines.slice(1)).toEqual([
    "FRA,1836-01-01,10,7.44,,,,,,,,,,France",
    "FRA,1837-01-01,13.65,7.44,,,0.365,,,,0,,,France",
    "FRA,1838-01-01,17.3,9.55,,,0.26739927,,,,2.2,,,France",
    `FRA,1838-07-02,19.12,9.55,380,50000,0.23594053,,,,0,,,France`,
    'TUS,1838-01-01,,,8,,,,,,,0.25,,"Tuscany, Grand Duchy"',
    'TUS,1838-07-02,0,,8,,,,,,,0.25,,"Tuscany, Grand Duchy"',
    "",
  ]);
});

test("a mean ranks countries of a million people, and none while many lack a record", async () => {
  const days = (living: number[]) =>
    ofEachMeasure((measure) =>
      Float64Array.from(
        { gdp: [1, 1, 1, NaN, 9, 5, 5, NaN], standardOfLiving: [1, 1, 1, 1, ...living] }[
          measure as string
        ] ?? Array(8).fill(NaN),
      ),
    );
  const people = Float64Array.of(9e6, 2e6, 5e5, 3e6);
  const { gdp, standardOfLiving } = figuresOf(days([10, 12, 20, 30]), people);
  expect([gdp.ranked, ...gdp.rank]).toEqual([3, 1, 2, 2, 0]);
  expect([standardOfLiving.ranked, ...standardOfLiving.rank]).toEqual([2, 2, 1, 0, 0]);
  expect(standardOfLiving.isPartial).toBe(false);
  expect(figuresOf(days([10, NaN, 20, 30]), people).standardOfLiving.isPartial).toBe(true);
});

test("a chart draws another country as a line only where most of its record is known", () => {
  const drawn = (record: string) =>
    steadyRecord(Array.from(record, (x) => (x === "." ? null : 1)))
      .map((x) => (x === null ? "." : "x"))
      .join("");
  expect(drawn("xxx..x.xxx")).toBe("xxx....xxx");
  expect(drawn("xxx..x...x")).toBe(".........x");
  // It ended.
  expect(drawn("xxxxxx.")).toBe("xxxxxx.");
});
