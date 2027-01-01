import { expect, it } from "vitest";
import type { CountryLand, LandChange } from "@/wasm/wasm_eu4";
import type { LaneWar } from "../../campaign/wars";
import { dayNumber, parseDate } from "@/lib/gameDate";
import { landPeriods } from "@/features/map/landShades";
import { landModel, paintLand, rowProvinces } from "./land";

const day = (date: string) => dayNumber(parseDate(date)!);
const end = day("1500-01-01");
const change = (
  date: string,
  gained: boolean,
  tag: string | undefined,
  provinces: number[],
  war?: string,
): LandChange => ({ date, gained, other: tag ? { tag, name: tag } : undefined, war, provinces });
const war = (from: string, to: string | null): LaneWar => ({
  name: "Nile",
  tag: "NBI",
  from: day(from),
  to: to === null ? null : day(to),
  defender: false,
  casualties: 0,
});
const wars = [war("1448-01-01", "1452-01-01"), war("1468-01-01", null)];
const land: CountryLand = {
  start: "1444-11-11",
  heldAtStart: [1],
  changes: [
    change("1450-01-01", true, "MAM", [2, 3], "Nile"),
    change("1451-01-01", true, undefined, [4]),
    change("1452-01-01", true, "FNJ", [5], "Nile"),
    change("1470-01-01", false, "MAM", [2, 3], "Nile"),
    change("1471-01-01", true, "MAM", [2], "Nile"),
    change("1490-01-01", true, "ALO", [6]),
    change("1490-01-01", true, "MKU", [7]),
    change("1491-01-01", true, "FNJ", [8]),
  ],
  provinces: [1, 2, 3, 4, 5, 6, 7, 8].map((id) => ({ id, name: `P${id}` })),
};
const model = landModel(land, wars, end);

it("has one row for each war and kind, and joins other changes of one day", () => {
  const rows = model.rows.map((x) => [
    x.gained,
    wars.indexOf(x.war!),
    rowProvinces(x).map((x) => x.id),
  ]);
  expect(rows).toEqual([
    [true, -1, [4]],
    [true, 0, [2, 3, 5]],
    [false, 1, [2, 3]],
    [true, 1, [2]],
    [true, -1, [6, 7]],
    [true, -1, [8]],
  ]);
  // The second peace of the first war came after another change.
  expect(model.rows[1].changes.map((x) => [x.before, x.after])).toEqual([
    [1, 3],
    [4, 5],
  ]);
  expect(model.changes.map((x) => x.after)).toEqual([3, 4, 5, 3, 4, 5, 6, 7]);
});

it("colors each province by the last that happened to it", () => {
  // The color index is the ID; 9 is another country's, and 0 is left to the terrain.
  const colors = new Uint8Array(40).fill(255);
  colors.fill(0, 0, 4);
  const at = (date: string) => {
    const painted = paintLand(
      model,
      Uint16Array.from({ length: 10 }, (_, i) => i),
      day(date),
      colors,
    );
    return (id: number) => [...painted.subarray(id * 4, id * 4 + 4)];
  };
  const [before, after] = [at("1470-01-01"), at("1500-01-01")];
  const other = before(9);
  expect(before(0)).toEqual([0, 0, 0, 0]);
  expect(before(8)).toEqual(other);
  // Lost land is another color than any held; once taken back it is as the land of that time.
  expect(before(2)).toEqual(before(3));
  expect([before(1), before(5), other]).not.toContainEqual(before(3));
  expect(after(3)).toEqual(before(3));
  expect(after(2)).not.toEqual(before(2));
  // From deep to pale.
  const light = [1, 5, 2, 8].map((id) => after(id)[1]);
  expect(light).toEqual(light.toSorted((a, b) => a - b));
  expect(new Set(light).size).toBeGreaterThan(2);
});

it("cuts the campaign at round years, without a sliver at either end", () => {
  const years = (from: string, to: string) => landPeriods(day(from), day(to)).map((x) => x.years);
  expect(years("1444-11-11", "1527-01-27").slice(0, 2)).toEqual(["1444–1450", "1450–1460"]);
  expect(years("1444-11-11", "1821-01-01")).toEqual([
    "1444–1500",
    ...[1500, 1550, 1600, 1650, 1700, 1750].map((x) => `${x}–${x === 1750 ? 1800 : x + 50}`),
    "1800–1821",
  ]);
  expect(years("1444-11-11", "1445-03-01")).toEqual(["1444–1445"]);
});
