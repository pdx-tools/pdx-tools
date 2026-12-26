import { expect, it } from "vitest";
import { landMoves, NONE } from "../../tables";
import type { Tables } from "../../tables";
import { expensesOf, landHistory } from "./figures";

it("counts land by who had it then and who has it now", () => {
  // [location, day, owner]
  const history = [
    [0, 0, 1], // taken
    [0, 150, 0],
    [1, 0, 1], // taken before the day
    [1, 50, 0],
    [2, 0, 0], // lost and won back
    [2, 120, 1],
    [2, 180, 0],
    [3, 0, 1], // taken at an unknown time
    [3, NONE, 0],
    [4, 0, 0], // lost to 3, who lost it too
    [4, 130, 3],
    [4, 140, 1],
    [5, 0, 0], // given to a subject
    [5, 150, 2],
    [6, 0, 1], // taken long ago, and again from rebels
    [6, 20, 0],
    [6, 160, 3],
    [6, 170, 0],
  ];
  const column = (i: number) => Uint32Array.from(history, (row) => row[i]);
  const tables = {
    countries: { overlord: Uint32Array.of(NONE, NONE, 0, NONE) },
    locations: { owner: Uint32Array.of(0, 0, 0, 0, 1, 2, 0) },
    ownership: { location: column(0), day: column(1), owner: column(2) },
  } as unknown as Tables;

  const { gained, lost, apart } = landMoves(tables, 100);
  expect([...gained]).toEqual([1, 1, 0, 0]);
  expect([...lost]).toEqual([1, 1, 0, 0]);
  expect([...apart]).toEqual([-1, 0, 1, 0]);
  expect(landHistory(tables.ownership, 0, 0, (row) => row === 2, 100)).toMatchObject({
    gained: [{ row: 1, locations: 4, days: [150, 50, NONE, 20] }],
    lost: [{ row: 3, locations: 1, days: [130] }],
    given: [{ row: 2, locations: 1, days: [150] }],
  });
});

it("sets income and balance against each other from the last month back", () => {
  const months = { monthlyIncome: [10, 20, 30], monthlyBalance: [1, 2, 3, 4] };
  expect(expensesOf(months)).toEqual([8, 17, 26]);
});
