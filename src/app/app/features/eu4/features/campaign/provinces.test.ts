import { expect, it } from "vitest";
import type { AnalysisSave } from "@/features/eu4/analysis/campaignSaves";
import type { HeldProvince, Lineage, ProvincePlace } from "@/wasm/wasm_eu4";
import {
  developmentDistributions,
  firstSaveIn,
  provinceRows,
  provinceTotals,
  provincesData,
  tableItems,
} from "./provinces";

// After Kush: Alodia forms Nubia before the third save. The Mamluks built
// Cairo up before Nubia took it in the fourth save; Soba grew under both of
// Nubia's tags; Gezira was lost in the third save and regained in the
// fourth. Each province's owner, whether Nubia held it, and its development,
// in each of the five saves.
type State = [owner: string, held: boolean, development: number];
const states: Record<number, State[]> = {
  361: [
    ["MAM", false, 24],
    ["MAM", false, 26],
    ["MAM", false, 33],
    ["NBI", true, 33],
    ["NBI", true, 33],
  ],
  1239: [
    ["ALO", true, 7],
    ["ALO", true, 7],
    ["NBI", true, 30],
    ["NBI", true, 30],
    ["NBI", true, 41],
  ],
  1240: [
    ["ALO", true, 4],
    ["ALO", true, 4],
    ["FNJ", false, 5],
    ["NBI", true, 6],
    ["NBI", true, 6],
  ],
};
const snapshots = ["s0", "s1", "s2", "s3", "s4"];
const lineage: Lineage = {
  tags: [
    { tag: "ALO", until: "1450-01-01" },
    { tag: "NBI", from: "1450-01-01" },
  ],
  kind: "country",
};

/** A reply of some of the snapshots: Nubia's series and the runs of its provinces. */
function reply(ids: readonly string[]) {
  const saves = ids.map((id) => snapshots.indexOf(id));
  const provinces: HeldProvince[] = Object.entries(states).map(([id, of]) => {
    const runs: HeldProvince["runs"] = [];
    saves.forEach((save, from) => {
      const [owner, held, development] = of[save];
      const last = runs.at(-1);
      if (last?.owner !== owner || last.held !== held || last.development !== development)
        runs.push({ from, owner, held, development });
    });
    return { id: Number(id), runs };
  });
  const values = saves.map((save) => ({
    kind: "value" as const,
    tag: save < 2 ? "ALO" : "NBI",
    held: save < 2 ? 0 : 1,
    value: Object.values(states).reduce((sum, x) => sum + (x[save][1] ? x[save][2] : 0), 0),
  }));
  return { series: [{ lineage, values, played: true }], runs: [{ lineage, provinces }] };
}
const provinces = reply(snapshots).runs[0].provinces;
const at = [0, 1, 2, 3, 4];

it("counts change only while held, from where the hold in view began", () => {
  const rows = provinceRows(provinces, at, 4, 0);
  expect(rows).toEqual([
    {
      id: 361,
      development: 33,
      base: 33,
      change: 0,
      since: 3,
      acquired: { from: "MAM", by: "NBI" },
    },
    // Alodia becoming Nubia takes nothing.
    { id: 1239, development: 41, base: 7, change: 34, since: 0, acquired: null },
    {
      id: 1240,
      development: 6,
      base: 6,
      change: 0,
      since: 3,
      acquired: { from: "FNJ", by: "NBI" },
    },
  ]);
  // Cairo is not Nubia's before the fourth save.
  expect(provinceRows(provinces, at, 2, 0).map((x) => x.id)).toEqual([1239]);
});

it("splits the total into the start, what was acquired and the change", () => {
  expect(provinceTotals(provinceRows(provinces, at, 4, 0))).toEqual({
    count: 3,
    atStart: 7,
    acquired: 39,
    development: 80,
    change: 34,
  });
  // Zoomed to the fourth save, every hold starts in view: nothing was acquired since.
  expect(provinceTotals(provinceRows(provinces, at, 4, 3))).toEqual({
    count: 3,
    atStart: 69,
    acquired: 0,
    development: 80,
    change: 11,
  });
  // A zoom that starts between the second and third saves counts from the third, where
  // Soba is 30 and Gezira is not held.
  const days = [0, 100, 200, 300, 400];
  expect(firstSaveIn(days, null)).toBe(0);
  const from = firstSaveIn(days, [150, 400]);
  expect(from).toBe(2);
  expect(provinceTotals(provinceRows(provinces, at, 4, from))).toEqual({
    count: 3,
    atStart: 30,
    acquired: 39,
    development: 80,
    change: 11,
  });
});

it("counts the provinces held at a save by their development", () => {
  const distributions = developmentDistributions(provinces, at);
  // Soba at 7 and Gezira at 4; Cairo is the Mamluks'.
  expect(distributions[0]).toEqual([1, 1, 0, 0, 0, 0, 0, 0, 0]);
  // Soba alone, at 30: the Mamluks hold Cairo and Funj holds Gezira.
  expect(distributions[2]).toEqual([0, 0, 0, 0, 0, 0, 1, 0, 0]);
  // Gezira at 6, Cairo at 33 and Soba at 41.
  expect(distributions[4]).toEqual([0, 1, 0, 0, 0, 0, 1, 0, 1]);
  // A save that waits for its figures has none, and not those of the save before it.
  const waiting = developmentDistributions(provinces, [0, -1, 2]);
  expect(waiting).toEqual([distributions[0], Array(9).fill(0), distributions[2]]);
});

it("sees no change of owner in a save that the list leaves out", () => {
  // The list leaves out s2, where Funj held Gezira.
  const saves = ["s0", "s1", "s3", "s4"].map(
    (id) => ({ save: { key: id }, snapshot: { id } }) as AnalysisSave,
  );
  const data = provincesData(reply(snapshots), snapshots, saves, null);
  const held = data.provinces.get(data.rows[0].key)!;
  const gezira = provinceRows(held, data.at, 2, 0).find((x) => x.id === 1240);
  expect(gezira).toMatchObject({ base: 4, change: 2, acquired: null });
});

const place = (id: number, name: string, area: string, size: number, region: string) =>
  ({
    id,
    name,
    area: { key: area, name: area, provinces: size },
    region: { key: region, name: region, provinces: 10 },
  }) satisfies ProvincePlace;
const places = new Map(
  [
    place(361, "Cairo", "Bahari", 4, "Egypt"),
    place(1239, "Soba", "Upper Nubia", 2, "Nubia"),
    place(1240, "Gezira", "Upper Nubia", 2, "Nubia"),
  ].map((x) => [x.id, x]),
);

it("groups the area sort by region and area, ordered by development", () => {
  const rows = provinceRows(provinces, at, 4, 0);
  const names = (descending: boolean) =>
    tableItems(rows, places, { key: "area", descending }).map((item) =>
      item.kind === "province"
        ? item.place?.name
        : `${item.name} ${item.share.held}/${item.share.of} ${item.development}`,
    );
  expect(names(true)).toEqual([
    "Nubia 2/10 47",
    "Upper Nubia 2/2 47",
    "Soba",
    "Gezira",
    "Egypt 1/10 33",
    "Bahari 1/4 33",
    "Cairo",
  ]);
  expect(names(false)).toEqual([
    "Egypt 1/10 33",
    "Bahari 1/4 33",
    "Cairo",
    "Nubia 2/10 47",
    "Upper Nubia 2/2 47",
    "Soba",
    "Gezira",
  ]);
});
