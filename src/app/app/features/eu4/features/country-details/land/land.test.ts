import { expect, it } from "vitest";
import type { CountryLand, LandChange, LandHow, LocalizedTag } from "@/wasm/wasm_eu4";
import {
  landCauses,
  landCsv,
  landDevelopment,
  landLayers,
  landModel,
  landOn,
  ledgerRows,
} from "./land";
import type { LandSort } from "./land";
import type { LaneWar } from "../../campaign/wars";
import { dayNumber, parseDate } from "@/features/timeline/date";

const day = (date: string) => dayNumber(parseDate(date)!);
const tag = (tag: string, name: string) => ({ tag, name });
const mamluks = tag("MAM", "Mamluks");
const funj = tag("FNJ", "Funj");

// A province has as much development as its ID. Funj takes 1 and gives it back as a
// subject; 5 is taken from the Mamluks, lost and taken again; 20 is settled; 30 comes and
// goes on one day; 21 and 22 come from two countries of one province each.
const change = (
  date: string,
  how: LandHow,
  other: LocalizedTag | undefined,
  provinces: number[],
  war?: string,
): LandChange => ({ date, how, other, war, provinces });
const changes = [
  change("1450-01-01", "TakenInWar", mamluks, [5, 6, 7, 8], "Nile"),
  change("1451-01-01", "HandedOver", funj, [1]),
  change("1452-01-01", "Settled", undefined, [20]),
  change("1453-01-01", "Received", funj, [30]),
  change("1453-01-01", "GivenAway", mamluks, [30]),
  change("1460-01-01", "Returned", funj, [1]),
  change("1470-01-01", "LostInWar", mamluks, [5, 6], "Nile"),
  change("1480-01-01", "TakenInWar", mamluks, [5], "Nile"),
  change("1490-01-01", "Integrated", tag("ALO", "Alodia"), [21]),
  change("1490-01-01", "Integrated", tag("MKU", "Makuria"), [22]),
];
const ids = [1, 2, 5, 6, 7, 8, 20, 21, 22, 30];
const land: CountryLand = {
  start: "1444-11-11",
  heldAtStart: [1, 2],
  changes,
  provinces: ids.map((id) => ({
    id,
    name: `P${id}`,
    startDevelopment: id - 1,
    development: id,
    // Funj added the point that 1 gained.
    developed: id === 1 ? 0 : 1,
  })),
};
const war = (from: string, to: string | null): LaneWar => ({
  name: "Nile",
  tag: "MAM",
  from: day(from),
  to: to === null ? null : day(to),
  defender: false,
  casualties: 1000,
});
const wars = [
  war("1448-01-01", "1452-01-01"),
  war("1468-01-01", "1470-01-01"),
  war("1479-01-01", null),
];
const model = landModel(land, wars);
const byDay: LandSort = { key: "day", descending: true };

it("has each province in one layer on each day, in both views", () => {
  const holds = new Set<number>();
  const gone = new Set<number>();
  const start = { date: land.start, how: "Start" as const, provinces: land.heldAtStart };
  const states = new Map<number, { held: number[]; gone: number[] }>();
  for (const { date, how, provinces } of [start, ...changes]) {
    const [to, from] = landCauses[how].side === "held" ? [holds, gone] : [gone, holds];
    for (const id of provinces) {
      to.add(id);
      from.delete(id);
    }
    states.set(day(date), { held: [...holds].sort(), gone: [...gone].sort() });
  }
  expect(model.days).toEqual([...states.keys()]);
  for (const view of ["country", "origin"] as const) {
    const layers = landLayers(model, view);
    model.days.forEach((day, step) => {
      for (const side of ["held", "gone"] as const) {
        const land = layers[side].flatMap((x) => landOn(x.stays, day));
        expect(land.sort()).toEqual(states.get(day)![side]);
        expect(layers[side].reduce((sum, x) => sum + x.counts[step], 0)).toBe(land.length);
      }
    });
  }
});

it("keeps the origin of land that a subject returns, and dates the rest anew", () => {
  const { held } = landLayers(model, "origin");
  const now = held.map((x) => [x.id, landOn(x.stays, day("1500-01-01")).sort()]);
  expect(now).toEqual([
    ["held Start", [1, 2]],
    ["held TakenInWar", [5, 7, 8]],
    ["held Settled", [20]],
    ["held Integrated", [21, 22]],
  ]);
});

it("gives each row the development of its provinces, lost since or not", () => {
  const rows = ledgerRows(model, null, byDay).filter((x) => x.other?.tag === "MAM");
  expect(rows.map((x) => x.development)).toEqual([5, 5 + 6, 30, 5 + 6 + 7 + 8]);
});

it("splits the development of each province once, however often it came", () => {
  // 1 came back from a subject and 5 was taken twice; 6 and 30 are gone.
  expect(landDevelopment(model, null)).toEqual({
    held: { start: 1, founding: 0, acquired: 78, developed: 7, total: 86 },
    former: 2,
  });
  const lost = landLayers(model, "origin").gone.find((x) => x.id === "gone LostInWar")!;
  expect(landDevelopment(model, lost)).toEqual({
    held: { start: 0, founding: 0, acquired: 4, developed: 1, total: 5 },
    former: 1,
  });
  const given = landLayers(model, "origin").gone.find((x) => x.id === "gone GivenAway")!;
  expect(landDevelopment(model, given)).toEqual({ held: null, former: 1 });
});

it("has no split when the save does not record who developed the land", () => {
  const provinces = land.provinces.map((x) => ({ ...x, developed: undefined }));
  expect(landDevelopment(landModel({ ...land, provinces }, wars), null)).toBeNull();
});

it("finds the war of a peace by its days, among wars of one name", () => {
  const rows = ledgerRows(model, null, byDay).filter((x) => x.other?.tag === "MAM");
  expect(rows.map((x) => x.war)).toEqual([wars[2], wars[1], null, wars[0]]);
});

it("names the large countries, and a small one only when it is alone", () => {
  expect(landLayers(model, "country").gone.map((x) => x.id)).toEqual([
    "gone HandedOver",
    "gone MAM",
  ]);
  // 100 provinces of the start put a country of one under the least share.
  const large = Array.from({ length: 100 }, (_, i) => 100 + i);
  const layersWith = (changes: LandChange[]) =>
    landLayers(
      landModel(
        {
          ...land,
          heldAtStart: large,
          changes,
          provinces: [
            ...land.provinces,
            ...[...large, ...changes.flatMap((x) => x.provinces)].map((id) => ({
              ...land.provinces[0],
              id,
            })),
          ],
        },
        [],
      ),
      "country",
    ).held.map((x) => x.id);
  expect(layersWith(changes.slice(-1))).toEqual(["held Start", "held MKU"]);
  expect(layersWith(changes.slice(-2))).toEqual(["held Start", "held others"]);
  // Ten countries of three provinces each, of which the list has room for eight.
  const many = Array.from({ length: 10 }, (_, i) =>
    change(
      "1450-01-01",
      "Integrated",
      tag(`X0${i}`, `X${i}`),
      [0, 1, 2].map((x) => 200 + 3 * i + x),
    ),
  );
  const named = many.slice(0, 8).map((x) => `held ${x.other!.tag}`);
  expect(layersWith(many)).toEqual(["held Start", ...named, "held others"]);
});

it("narrows the ledger to the land of a layer, and exports what it lists", () => {
  const settled = landLayers(model, "origin").held.find((x) => x.id === "held Settled")!;
  expect(landCsv(ledgerRows(model, settled, byDay), day("1500-01-01"))).toBe(
    "date,change,how,country,war,province,development 1500-01-01,developed\n" +
      "1452-01-01,gained,Settled,,,P20,20,1\n",
  );
  // Land once taken from the Mamluks, with the row of its loss.
  const taken = landLayers(model, "country").held.find((x) => x.id === "held MAM")!;
  const byCount = ledgerRows(model, taken, { key: "provinces", descending: false });
  expect(byCount.map((x) => [x.cause, x.provinces.length])).toEqual([
    ["LostInWar", 2],
    ["TakenInWar", 1],
    ["TakenInWar", 4],
  ]);
});
