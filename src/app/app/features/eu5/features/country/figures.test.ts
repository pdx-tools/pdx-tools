import { expect, it } from "vitest";
import { landMoves, NONE } from "../../tables";
import type { Tables } from "../../tables";
import { expensesOf } from "./figures";

it("counts land by who had it then and who has it now", () => {
  // The owners of each location as `owner@day`, with `?` for a day that is not known
  const land = [
    "1@0 0@150", // taken
    "1@0 0@50", // taken before the day
    "0@0 1@120 0@180", // lost and won back
    `1@0 0@${NONE}`, // taken at an unknown time
    "0@0 3@130 1@140", // lost to 3, who lost it too
    "0@0 2@150", // given to a subject
    "1@0 0@20 3@160 0@170", // taken long ago, and again from rebels
    "0@0 3@160 0@161", // lost to rebels for a day
    "2@0", // always a subject's
    "0@0 1@0", // lost on the first day of the record
    "1@0 0@140? 3@140", // came at an unknown time, and lost
    "1@0 0@140 3@140", // passed on within the day
    "1@0 0@150 3@151 0@152", // taken, with a day of rebels after it
    "0@0 2@130 3@160? 2@160", // given to a subject, who had rebels
    "0@0 3@150? 2@150", // with a subject, after rebels
    "1@0 0@150 2@151", // taken, and given to a subject at once
    "0@150 1@151", // settled for a day
  ].map((owners) => owners.split(" ").map((held) => held.split(/[@?]/)));
  const entries = land.flatMap((owners, location) =>
    owners.map(([owner, day, unknown]) => [location, +day, +(unknown === undefined), +owner]),
  );
  const column = (i: number) => Uint32Array.from(entries, (entry) => entry[i]);
  const tables = {
    countries: { overlord: Uint32Array.of(NONE, NONE, 0, NONE) },
    locations: { owner: Uint32Array.from(land, (owners) => +owners[owners.length - 1][0]) },
    ownership: { location: column(0), day: column(1), dayKnown: column(2), owner: column(3) },
  } as unknown as Tables;

  const { gained, lost, apart } = landMoves(tables, 100);
  expect([...gained]).toEqual([2, 2, 1, 2]);
  expect([...lost]).toEqual([1, 5, 0, 0]);
  expect([...apart]).toEqual([-3, 0, 3, 0]);
});

it("sets income and balance against each other from the last month back", () => {
  const months = { monthlyIncome: [10, 20, 30], monthlyBalance: [1, 2, 3, 4] };
  expect(expensesOf(months)).toEqual([8, 17, 26]);
});
