import { describe, expect, it } from "vitest";
import { expandLosses } from "./losses";

describe("expandLosses", () => {
  it("counts every ship type once in the navy totals", () => {
    // Land slots are zero; each ship type's battle, attrition and capture are distinct.
    const ships = [1, 10, 100, 2, 20, 200, 4, 40, 400, 8, 80, 800];
    const losses = expandLosses([0, 0, 0, 0, 0, 0, 0, 0, 0, ...ships]);
    expect(losses.navyTotalBattle).toBe(1 + 2 + 4 + 8);
    expect(losses.navyTotalAttrition).toBe(10 + 20 + 40 + 80);
    expect(losses.navyTotalCapture).toBe(100 + 200 + 400 + 800);
    expect(losses.navyTotal).toBe(1665);
    expect(losses.total).toBe(1665);
  });
});
