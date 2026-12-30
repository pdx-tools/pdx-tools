import { expect, it } from "vitest";
import type { Eu5SnapshotDescriptor } from "./analysisTypes";
import { campaignHistoryCsv, indexedValues } from "./csv";

const snap = (id: string, year: number, campaignId = "camp-1"): Eu5SnapshotDescriptor =>
  ({
    id,
    campaignId,
    gameVersion: "1.4.0",
    contentHash: `hash-${id}`,
    dateSort: year * 10000 + 101,
    date: { year, month: 1, day: 1 },
  }) as unknown as Eu5SnapshotDescriptor;

it("indexes series to first finite observation = 100 while preserving gaps", () => {
  expect(indexedValues([null, 20, 40, undefined, Number.NaN, 10], true)).toEqual([
    null,
    100,
    200,
    null,
    null,
    50,
  ]);
  expect(indexedValues([0, 10], true)).toEqual([null, null]);
  expect(indexedValues([10, null, 25], false)).toEqual([10, null, 25]);
});

it("formats campaign history CSV using shared formula-safe quoting", () => {
  const snapshots = {
    s1: snap("s1", 1400, "=CAMP"),
    s2: snap("s2", 1450, "=CAMP"),
  };
  const csv = campaignHistoryCsv(
    snapshots,
    ["s1", "s2"],
    [
      { entity: '=France, "West"', values: [Math.fround(12.3), null] },
      { entity: "Castile", values: [10, 20] },
    ],
    { metric: "Price", good: "wheat", indexed: false },
  );
  expect(csv.trim().split("\n")).toEqual([
    "date,campaign,game_version,entity,good,metric,value_basis,value,save_content_hash",
    `1400-01-01,'=CAMP,1.4.0,"'=France, ""West""",wheat,Price,raw,12.3,hash-s1`,
    "1400-01-01,'=CAMP,1.4.0,Castile,wheat,Price,raw,10,hash-s1",
    `1450-01-01,'=CAMP,1.4.0,"'=France, ""West""",wheat,Price,raw,,hash-s2`,
    "1450-01-01,'=CAMP,1.4.0,Castile,wheat,Price,raw,20,hash-s2",
  ]);
});

it("records indexed basis when indexed export is requested", () => {
  const snapshots = { s1: snap("s1", 1400), s2: snap("s2", 1450) };
  const csv = campaignHistoryCsv(snapshots, ["s1", "s2"], [{ entity: "Paris", values: [2, 3] }], {
    metric: "Price",
    good: "iron",
    indexed: true,
  });
  expect(csv.trim().split("\n")[1]).toBe(
    "1400-01-01,camp-1,1.4.0,Paris,iron,Price,first_observation_100,100,hash-s1",
  );
  expect(csv.trim().split("\n")[2]).toBe(
    "1450-01-01,camp-1,1.4.0,Paris,iron,Price,first_observation_100,150,hash-s2",
  );
});

it("places per-line names in the metric column rather than entity", () => {
  const snapshots = { s1: snap("s1", 1400) };
  const csv = campaignHistoryCsv(
    snapshots,
    ["s1"],
    [
      { entity: "France", metric: "Development", values: [120] },
      { entity: "France", metric: "Eff. dev.", values: [80] },
    ],
    { metric: "Development" },
  );
  expect(csv.trim().split("\n")).toEqual([
    "date,campaign,game_version,entity,good,metric,value_basis,value,save_content_hash",
    "1400-01-01,camp-1,1.4.0,France,,Development,raw,120,hash-s1",
    "1400-01-01,camp-1,1.4.0,France,,Eff. dev.,raw,80,hash-s1",
  ]);
});
