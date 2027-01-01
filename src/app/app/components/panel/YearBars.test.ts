import { expect, test } from "vitest";
import { commonRange, ticksOf } from "./YearBars";

test("one year of a war does not flatten the others, and 0 stays on the scale", () => {
  const years = Array.from({ length: 48 }, (_, i) => 0.02 + (i % 5) / 100);
  const [low, high] = commonRange([...years, 1.22]);
  expect(low).toBeLessThan(0);
  expect(high).toBeGreaterThan(0.06);
  expect(high).toBeLessThan(0.1);
  // Without a leap, every bar is whole.
  expect(commonRange([-0.03, ...years])[0]).toBeLessThan(-0.03);
});

test("a high strip has a scale of several values, and a low one has 0 at least", () => {
  expect(ticksOf(-12, 31, 120)).toEqual([0, 20]);
  expect(ticksOf(-31, 2, 30)).toEqual([0, -30]);
  expect(ticksOf(-0.04, 0.04, 20)).toEqual([0]);
});
