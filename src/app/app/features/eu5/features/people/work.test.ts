import { expect, test } from "vitest";
import { waysOf } from "./work";

test("a country's ways to a higher tax base end at what others have reached", () => {
  // 20% employed, and half of the wealth kept
  const work = { people: 1e6, working: 2e5, free: 7e5, tax: 100, wealth: 200 };
  expect(waysOf(work, { employed: 0.3, control: 0.8 })).toEqual([
    { by: "employed", share: 0.3, perWorker: 500, gain: expect.closeTo(0.5) },
    { by: "control", share: 0.2, perWorker: 800, gain: expect.closeTo(0.6) },
  ]);
  expect(waysOf(work, { employed: 0.1, control: 0.4 })).toEqual([]);
  // The save does not say who works there.
  expect(waysOf({ ...work, working: NaN }, { employed: 0.3, control: 0.8 })).toEqual([]);
});
