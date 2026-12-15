import { describe, expect, it } from "vitest";
import { LANE_ROWS, laneBars, laneWarAt, warWindow } from "./wars";

const war = (from: number, to: number | null) => ({ from, to });

describe("laneBars", () => {
  const lane = (spans: [number, number][]) =>
    spans.map(([from, to], i) => ({ from, to, name: `${i}`, defender: false, casualties: 0 }));

  it("splits the lane only while two wars run at once", () => {
    // A war that runs inside a longer one, then one that starts as the longer one ends.
    const wars = lane([
      [0, 100],
      [40, 60],
      [100, 120],
    ]);
    expect(laneBars(wars, 200)).toEqual({
      rows: 2,
      bars: [
        { war: 0, from: 0, to: 40, row: 0, alone: true },
        { war: 0, from: 40, to: 60, row: 0, alone: false },
        { war: 1, from: 40, to: 60, row: 1, alone: false },
        { war: 0, from: 60, to: 100, row: 0, alone: true },
        { war: 2, from: 100, to: 120, row: 0, alone: true },
      ],
    });
  });

  it("gives a third war at once a row of its own, and a later war the first free row", () => {
    const wars = lane([
      [0, 100],
      [10, 90],
      [20, 80],
      [85, 120],
    ]);
    const { rows, bars } = laneBars(wars, 200);
    expect(rows).toBe(3);
    expect(
      wars.map((_, war) => [...new Set(bars.filter((x) => x.war === war).map((x) => x.row))]),
    ).toEqual([[0], [1], [2], [2]]);
    // Where three run, no two share a row.
    const at = (day: number) => bars.filter((x) => x.from <= day && day < x.to);
    expect(at(50).map((x) => [x.war, x.row, x.alone])).toEqual([
      [0, 0, false],
      [1, 1, false],
      [2, 2, false],
    ]);
    expect(at(110).map((x) => [x.war, x.alone])).toEqual([[3, true]]);
  });

  it("puts a fourth war at once and on in a shared last row, where a click still reaches each", () => {
    // Twelve wars at once, the last joined at 110 and all still running at 500.
    const wars = lane(Array.from({ length: 12 }, (_, i) => [i * 10, 1000 - i] as [number, number]));
    const { rows, bars } = laneBars(wars, 2000);
    expect(rows).toBe(LANE_ROWS);
    // At 500 all twelve run: three rows of their own, then the shared last row.
    const at500 = bars.filter((x) => x.from <= 500 && x.to > 500).map((x) => x.row);
    expect(at500).toEqual([0, 1, 2, 3, 3, 3, 3, 3, 3, 3, 3, 3]);
    // Just after its join, a click in its row opens that war.
    const under = (day: number) =>
      wars.flatMap((war, i) => (war.from <= day && day <= war.to ? [i] : []));
    const rowOf = (war: number) => bars.find((x) => x.war === war)!.row;
    wars.forEach((war, i) => expect(laneWarAt(wars, bars, under(war.from + 1), rowOf(i))).toBe(i));
  });

  it("opens the war in the row clicked, not one that began later in another", () => {
    const wars = lane([
      [0, 100],
      [40, 60],
    ]);
    const { bars } = laneBars(wars, 200);
    expect(laneWarAt(wars, bars, [0, 1], 0)).toBe(0);
    expect(laneWarAt(wars, bars, [0, 1], 1)).toBe(1);
  });
});

describe("warWindow", () => {
  const days = [0, 365, 730, 1095];
  it("opens at the last save before the join and selects the first after the exit", () => {
    expect(warWindow(days, war(400, 800), 3)).toEqual({ from: 1, to: 3 });
    // A join or exit on a save's day keeps that save.
    expect(warWindow(days, war(365, 730), 3)).toEqual({ from: 1, to: 2 });
  });
  it("selects the open save while the war runs, and starts at the first save before any", () => {
    expect(warWindow(days, war(-50, null), 2)).toEqual({ from: 0, to: 2 });
  });
});
