import { describe, expect, it } from "vitest";
import { laneBars, warWindow } from "./wars";

const war = (from: number, to: number | null) => ({ from, to });

describe("laneBars", () => {
  it("halves the lane only while two wars run at once", () => {
    // A war that runs inside a longer one, then one that starts as the longer one ends.
    const wars = [war(0, 100), war(40, 60), war(100, 120)].map((x, i) => ({
      ...x,
      name: `${i}`,
      defender: false,
      menLost: 0,
    }));
    expect(laneBars(wars, 200)).toEqual([
      { war: 0, from: 0, to: 40, row: 0, alone: true },
      { war: 0, from: 40, to: 60, row: 0, alone: false },
      { war: 1, from: 40, to: 60, row: 1, alone: false },
      { war: 0, from: 60, to: 100, row: 0, alone: true },
      { war: 2, from: 100, to: 120, row: 0, alone: true },
    ]);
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
