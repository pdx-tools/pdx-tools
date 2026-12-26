import { expect, test } from "vitest";
import { NONE } from "../../tables";
import type { Scope, Tables } from "../../tables";
import { waysOf, workOf } from "./work";

test("free peasants earn what work makes in their own location", () => {
  // Two locations of the first country, one of the second, and one that nobody owns
  const tables = {
    countries: { refs: [{}, {}] },
    locations: {
      owner: [0, 0, 1, NONE],
      people: [10_000, 10_000, 5_000, 900],
      working: [5_000, 1_000, NaN, 0],
      freePeasants: [1_000, 8_000, NaN, 0],
      tax: [10, 1, 3, 0],
      possibleTax: [10, 5, 3, 0],
    },
  } as unknown as Pick<Tables, "countries" | "locations">;
  const [first, second] = workOf(tables, { mask: Uint8Array.of(1, 1, 1, 1) } as Scope);

  // 1,000 at 2 ducats per 1,000, and 8,000 at 1
  expect(first.gain).toBeCloseTo(10);
  const [peasants, control] = waysOf(first, 0.8);
  expect(peasants).toMatchObject({ share: 0.75, result: expect.closeTo(1050) });
  expect(control).toMatchObject({ share: 0.3, result: expect.closeTo(600) });
  // 11 of 15 ducats are kept already.
  expect(waysOf(first, 0.7)).toHaveLength(1);
  // The save does not say who works there.
  expect(waysOf(second, 0.8)).toEqual([]);
});
