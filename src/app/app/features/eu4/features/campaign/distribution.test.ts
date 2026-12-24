import { expect, it } from "vitest";
import type { HeldProvince } from "@/wasm/wasm_eu4";
import { developmentDistribution, developmentsAt } from "./distribution";

it("counts the provinces held at a save by their development", () => {
  // Cairo is taken in the second save, Gezira lost in it and Soba grows in the third.
  const provinces: HeldProvince[] = [
    {
      id: 361,
      runs: [
        { from: 0, development: undefined },
        { from: 1, development: 33 },
      ],
    },
    {
      id: 1240,
      runs: [
        { from: 0, development: 4 },
        { from: 1, development: undefined },
      ],
    },
    {
      id: 1239,
      runs: [
        { from: 0, development: 5 },
        { from: 2, development: 41 },
      ],
    },
  ];
  const at = (snapshot: number) => developmentDistribution(developmentsAt(provinces, snapshot));
  expect(at(0)).toEqual([1, 1, 0, 0, 0, 0, 0, 0, 0]);
  expect(at(1)).toEqual([0, 1, 0, 0, 0, 0, 1, 0, 0]);
  expect(at(2)).toEqual([0, 0, 0, 0, 0, 0, 1, 0, 1]);
});
