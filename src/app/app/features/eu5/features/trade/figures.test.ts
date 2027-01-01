import { expect, test } from "vitest";
import { marketsIn } from "./figures";
import type { Market } from "./figures";

// The first country has the centers of both markets, and the second only land in one of them.
const owner = Uint32Array.from([0, 0, 1, 1, 0]);
const locations = {
  owner,
  market: Uint32Array.from([1, 1, 1, 1, 0]),
  people: Uint32Array.from([50, 20, 300, 5, 90]),
};
const markets = [0, 1].map((row) => ({ row, people: 1000 }) as Market);
const marketsOf = (country: number) =>
  marketsIn(markets, locations, {
    kind: "countries",
    countries: Uint32Array.of(country),
    mask: Uint8Array.from(owner, (row) => Number(row === country)),
    partKind: new Uint8Array(),
    partId: new Uint32Array(),
    partRow: new Uint32Array(),
    partExcluded: new Uint8Array(),
  }).map(({ row, peopleHere, locationsHere }) => [row, peopleHere, locationsHere]);

test("a country without a market center has the market that it lives in", () => {
  expect(marketsOf(1)).toEqual([[1, 305, 2]]);
});

test("a market with several owners goes by the people of the filter in it", () => {
  expect(marketsOf(0)).toEqual([
    [0, 90, 1],
    [1, 70, 2],
  ]);
});
