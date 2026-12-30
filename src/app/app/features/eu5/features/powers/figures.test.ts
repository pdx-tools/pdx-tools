import { expect, test } from "vitest";
import { worldCast } from "./figures";
import type { Power } from "./figures";

/** Countries in the order of their rank, the first ten of them great powers */
const powers = (size: number, players: readonly number[] = []) =>
  Array.from({ length: size }, (_, row): Power => ({
    row,
    name: `Country ${row}`,
    player: players.includes(row) ? `Player ${row}` : "",
    rank: row + 1,
    isGreatPower: row < 10,
    points: 0,
    nationalIncome: 0,
    income: 0,
    perMillion: 0,
    people: 0,
    effective: 0,
    locations: 1,
  }));
const rowsOf = (of: readonly Power[]) => of.map(({ row }) => row);
const YEARS = [1400, 1450, 1500];

test("the world draws its great powers, the own country, the largest now and those that long were", () => {
  // 40 is the largest at the end only, 30 to 37 were until then, and 38 in the first year alone.
  const valueOf = (row: number, year: number) => {
    if (row === 40) return year === 1500 ? 900 : null;
    if (row >= 30 && row <= 37) return year === 1500 ? 1 : 500 - row;
    if (row === 38) return year === 1400 ? 800 : null;
    return row < 10 ? 100 - row : 2;
  };
  const { front, back } = worldCast(powers(41), 20, false, YEARS, valueOf);
  expect(rowsOf(front)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 20]);
  // Fifteen lines in all
  expect(rowsOf(back)).toEqual([40, 30, 31, 32]);
});

test("a multiplayer save has its players in color, and every great power also beyond the usual number", () => {
  const players = [3, 11, 12, 13, 14, 15, 16, 17, 18, 19, 25];
  const { front, back } = worldCast(powers(30, players), null, true, YEARS, (row) => 100 - row);
  expect(rowsOf(front)).toEqual(players.slice(0, 10));
  expect(rowsOf(back)).toEqual([0, 1, 2, 4, 5, 6, 7, 8, 9]);
});
