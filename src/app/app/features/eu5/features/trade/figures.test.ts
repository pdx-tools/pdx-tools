import { expect, test } from "vitest";
import { marketsIn, tradersOf } from "./figures";
import type { Market } from "./figures";

// Three markets. The first makes 100 and asks for 86, but sold so much that it is 14 short.
const trade = {
  market: Uint32Array.from([0, 1, 2]),
  good: Uint32Array.from([0, 0, 0]),
  made: Float32Array.from([100, 5, 40]),
  asked: Float32Array.from([86, 20, 40]),
  short: Float32Array.from([14, 4, 0]),
  price: Float32Array.from([1, 2, 1]),
};

test("a market that is short of what it sold still has a surplus", () => {
  const traders = tradersOf(trade, 0);
  expect(traders.map(({ row, deficit, surplus, short }) => [row, deficit, surplus, short])).toEqual(
    [
      [0, 0, 14, 14],
      [1, 15, 0, 4],
    ],
  );
});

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
