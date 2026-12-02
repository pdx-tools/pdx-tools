import { describe, expect, it } from "vitest";
import { inWindow, linearZoom, logName, logZoom, snapToEdges, zoomedAxes } from "./scatterZoom";
import type { ZoomWindow } from "./scatterZoom";

describe("linearZoom", () => {
  it("ends on ticks of a round step", () => {
    expect(linearZoom(1640, 4870)).toEqual({ min: 1500, max: 5000, interval: 500 });
    expect(linearZoom(22.7, 26.2)).toEqual({ min: 22.5, max: 26.5, interval: 0.5 });
    // 30 to 46 in steps of 3 put 45 and 46 next to each other.
    expect(linearZoom(30.4, 46.2)).toEqual({ min: 30, max: 48, interval: 2 });
  });

  it("gives 4 to 10 steps", () => {
    for (const [lo, hi] of [
      [0, 37],
      [0.012, 0.0391],
      [1_231_000, 1_233_000],
      [10, 41],
      [-3.2, 7.9],
    ] as const) {
      const { min, max, interval = NaN } = linearZoom(lo, hi);
      expect((max - min) / interval).toBeGreaterThanOrEqual(4);
      expect((max - min) / interval).toBeLessThanOrEqual(11);
    }
  });

  it("does not add a step for a float error", () => {
    expect(linearZoom(0.00007, 0.00009)).toEqual({
      min: 0.00007,
      max: 0.00009,
      interval: 0.000005,
    });
    expect(linearZoom(-0.00009, -0.00007)).toEqual({
      min: -0.00009,
      max: -0.00007,
      interval: 0.000005,
    });
  });

  it("keeps the ends of a box too small to round", () => {
    expect(linearZoom(0, Number.MIN_VALUE)).toEqual({ min: 0, max: Number.MIN_VALUE });
    expect(linearZoom(1.0000000000001, 1.0000000000002)).toEqual({
      min: 1.0000000000001,
      max: 1.0000000000002,
    });
  });

  it("does not go down to 0 from a box above it", () => {
    // The chart picks the ticks from 497, so the axis has no step.
    expect(linearZoom(497, 6300)).toEqual({ min: 497, max: 7000 });
    expect(linearZoom(0, 37)).toEqual({ min: 0, max: 40, interval: 5 });
  });
});

describe("logZoom", () => {
  it("ends on 1, 2 or 5 times a power of 10", () => {
    expect(logZoom(66.5, 3780)).toEqual({ min: 50, max: 5000 });
    expect(logZoom(100, 1000)).toEqual({ min: 100, max: 1000 });
    expect(logZoom(10, 10.000000005)).toEqual({ min: 10, max: 10.000000005 });
    expect(logZoom(1e307, 1.1e308)).toEqual({ min: 1e307, max: 1.1e308 });
  });
});

describe("zoomedAxes", () => {
  const log = { type: "log", name: logName("Total Development") };
  const value = { type: "value", name: "Avg Dev" };

  it("makes a narrow zoom of a log axis linear, with its plain name", () => {
    const axes = zoomedAxes({ x: log, y: value }, { x: [497, 4870], y: [12.4, 37.5] });
    expect(axes.x).toMatchObject({
      type: "value",
      name: "Total Development",
      min: 497,
      max: 5000,
      interval: undefined,
      axisLabel: { showMinLabel: false, showMaxLabel: false },
    });
    expect(axes.y).toMatchObject({ type: "value", min: 10, max: 40, interval: 5 });
  });

  it("zooms a linear axis no closer than its tick text can show", () => {
    const axes = zoomedAxes({ x: value, y: value }, { x: [1_231_000, 1_233_000], y: [0, 40] });
    const { min, max } = axes.x as unknown as { min: number; max: number };
    expect(max - min).toBeGreaterThanOrEqual(0.05 * 1_233_000);
  });

  it("keeps a wide zoom of a log axis log", () => {
    const axes = zoomedAxes({ x: log, y: value }, { x: [3, 4870], y: [0, 40] });
    expect(axes.x).toMatchObject({ type: "log", name: log.name, min: 2, max: 5000 });
  });

  it("keeps a log axis log when the box has its floor", () => {
    const floored = { ...log, min: 10 };
    const axes = zoomedAxes({ x: floored, y: value }, { x: [10, 190], y: [0, 40] });
    expect(axes.x).toMatchObject({ type: "log", min: 10 });
    // A box from the left edge can come back a little under the floor.
    expect(
      zoomedAxes({ x: floored, y: value }, { x: [9.999999999, 190], y: [0, 40] }).x,
    ).toMatchObject({ min: 10 });
    // The widened box starts under the floor.
    expect(
      zoomedAxes({ x: { ...log, min: 100 }, y: value }, { x: [101, 103], y: [0, 40] }).x.type,
    ).toBe("log");
    // The box starts a tenth of its range or less over the floor.
    expect(zoomedAxes({ x: floored, y: value }, { x: [10.1, 190], y: [0, 40] }).x.type).toBe("log");
    // A linear zoom over the floor does not round down to it.
    expect(zoomedAxes({ x: floored, y: value }, { x: [13, 35], y: [0, 40] }).x).toMatchObject({
      type: "value",
      min: 13,
      interval: undefined,
    });
    // A box far over the floor becomes linear.
    expect(
      zoomedAxes({ x: { ...log, min: 1 }, y: value }, { x: [497, 4870], y: [0, 40] }).x.type,
    ).toBe("value");
  });

  it("keeps two log axes on one kind of scale", () => {
    const axes = zoomedAxes({ x: log, y: log }, { x: [3, 4870], y: [200, 900] });
    expect([axes.x.type, axes.y.type]).toEqual(["log", "log"]);
  });
});

describe("inWindow", () => {
  const window: ZoomWindow = { x: [1e6, 4e7], y: [1000, 40000] };

  it("holds a point in the box, its edges included", () => {
    expect(inWindow([2e6, 5000], window)).toBe(true);
    expect(inWindow([1e6, 40000], window)).toBe(true);
    expect(inWindow([9e5, 5000], window)).toBe(false);
    expect(inWindow([2e6, 50000], window)).toBe(false);
  });
});

describe("snapToEdges", () => {
  const plot = { left: 56, top: 32, right: 600, bottom: 400 };
  const range: ZoomWindow = { x: [100_000.0000001, 4e6], y: [10.0000001, 5000] };
  const axes: ZoomWindow = { x: [100_000, 5e7], y: [10, 50_000] };
  const FLOORS = { x: true, y: true };

  it("takes a side drawn at the plot's edge to the axis's end, so dots on a floor stay in", () => {
    const drawn = { x: 57, y: 100, width: 200, height: 299 };
    const window = snapToEdges(range, drawn, plot, axes, FLOORS, 1e-9);
    expect(inWindow([100_000, 10], window)).toBe(true);
    expect(snapToEdges(range, drawn, plot, axes, FLOORS).x[0]).toBe(100_000);
    expect(window.x[1]).toBe(4e6);
  });

  it("leaves out what the plot does not show", () => {
    const zoomed: ZoomWindow = { x: [1e6, 5e7], y: [1000, 50_000] };
    const window = snapToEdges(
      range,
      { x: 57, y: 100, width: 200, height: 299 },
      plot,
      zoomed,
      FLOORS,
      1e-9,
    );
    expect(inWindow([200_000, 2000], window)).toBe(false);
  });

  it("snaps a side that is no longer a floor only by a hair", () => {
    // 7px inside the left edge of an inner zoom, so not at the plot's edge.
    const drawn = { x: 63, y: 100, width: 200, height: 200 };
    const window = snapToEdges(range, drawn, plot, axes, { x: false, y: false });
    expect(window.x[0]).toBe(range.x[0]);
    expect(snapToEdges(range, drawn, plot, axes, FLOORS).x[0]).toBe(100_000);
  });

  it("keeps a side drawn inside the plot", () => {
    expect(
      snapToEdges(range, { x: 120, y: 100, width: 100, height: 100 }, plot, axes, FLOORS),
    ).toEqual(range);
  });
});
