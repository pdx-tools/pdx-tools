import { expect, test } from "vitest";
import { tradersOf } from "./figures";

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
