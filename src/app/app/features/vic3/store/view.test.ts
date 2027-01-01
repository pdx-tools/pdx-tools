import { expect, test } from "vitest";
import type { Vic3Save } from "../types";
import { carryView, dayOf, openingView, pickIn, restoreView, subjectAt } from "./view";

/** Countries 1 (two states) and 2 (one state), in the order that is given */
const save = (day: number, countries: number[], states: [id: number, owner: number][]) =>
  ({
    startDay: 670_140,
    day,
    hasMap: true,
    players: [],
    countries: { id: countries },
    states: { id: states.map(([id]) => id), owner: states.map(([, owner]) => owner) },
  }) as unknown as Vic3Save;

test("a press picks a country, then a state in it", () => {
  const world = save(
    700_000,
    [1, 2],
    [
      [10, 0],
      [11, 0],
      [20, 1],
    ],
  );
  const start = openingView(world);
  const country = pickIn(start, subjectAt({ country: 0, state: 1 }, start.pick), world);
  expect(country).toMatchObject({ pick: { country: 0, state: null }, tab: null });
  const state = pickIn(country, subjectAt({ country: 0, state: 1 }, country.pick), world);
  expect(state).toMatchObject({ pick: { country: 0, state: 1 }, tab: "States" });
  // The tab stays for the next country, so that two can be compared.
  const next = pickIn(state, subjectAt({ country: 1, state: 2 }, state.pick), world);
  expect(next).toMatchObject({ pick: { country: 1, state: null }, tab: "States" });
});

test("the date of the bar holds only for a map mode with a record", () => {
  const world = save(700_000, [1], []);
  const view = { ...openingView(world), day: 680_000 };
  expect(dayOf({ ...view, mode: "gdp" }, world)).toBe(680_000);
  expect(dayOf({ ...view, mode: "standardOfLiving" }, world)).toBe(700_000);
});

test("the next save of a campaign keeps the pick by its id, and the bar at the end", () => {
  const before = save(
    690_000,
    [1, 2],
    [
      [10, 0],
      [11, 0],
      [20, 1],
    ],
  );
  const view = { ...openingView(before), pick: { country: 0, state: 1 } };
  const carried = carryView(view, before);

  const later = save(
    700_000,
    [2, 1],
    [
      [20, 0],
      [11, 1],
    ],
  );
  expect(restoreView(carried, later)).toMatchObject({
    day: 700_000,
    pick: { country: 1, state: 1 },
  });
  const lostState = save(
    700_000,
    [2, 1],
    [
      [11, 0],
      [10, 1],
    ],
  );
  expect(restoreView(carried, lostState).pick).toEqual({ country: 1, state: null });
  expect(restoreView(carried, save(700_000, [2], [])).pick).toBeNull();

  const moved = carryView({ ...view, day: 680_000 }, before);
  expect(restoreView(moved, later).day).toBe(680_000);
});
