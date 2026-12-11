import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MapNameLayer } from "./nameLayer";

const WORLD = 1000;
const CELL = 10;

type Drawn = { text: string; x: number; y: number; alpha: number; size: number };

/** A canvas that remembers the names drawn on it since it was cleared */
function fakeCanvas() {
  const drawn: Drawn[] = [];
  let at = { x: 0, y: 0 };
  const ctx = {
    globalAlpha: 1,
    font: "",
    setTransform: () => {},
    clearRect: () => drawn.splice(0),
    save: () => {
      at = { x: 0, y: 0 };
    },
    restore: () => {},
    translate: (x: number, y: number) => {
      at = { x: at.x + x, y: at.y + y };
    },
    rotate: () => {},
    strokeText: () => {},
    fillText: (text: string) =>
      drawn.push({
        text,
        ...at,
        alpha: ctx.globalAlpha,
        size: Number(ctx.font.match(/([\d.]+)px/)![1]),
      }),
    measureText: (text: string) => ({ width: text.length * 60 }),
  };
  const canvas = { width: 0, height: 0, getContext: () => ctx, addEventListener: () => {} };
  return { canvas: canvas as unknown as OffscreenCanvas, drawn };
}

const locationAt = (x: number, y: number) =>
  Math.floor(y / CELL) * (WORLD / CELL) + Math.floor(x / CELL);

/** A map of square locations with one realm from x 300 to 600 and y 100 to 200 */
function open() {
  const points = new Uint32Array(0x10000 * 2).fill(0xffffffff);
  const land: number[] = [];
  for (let y = CELL / 2; y < 500; y += CELL) {
    for (let x = CELL / 2; x < WORLD; x += CELL) {
      const id = locationAt(x, y);
      points.set([x, y], id * 2);
      if (x > 300 && x < 600 && y > 100 && y < 200) land.push(id);
    }
  }
  const { canvas, drawn } = fakeCanvas();
  const frame = { width: 800, height: 400, scaleFactor: 1 };
  const layer = new MapNameLayer(canvas, frame, { points, worldWidth: WORLD, locationAt });
  layer.setNames({
    names: [{ text: "France", locationCount: land.length }],
    locations: Uint16Array.from(land),
  });
  return { layer, drawn };
}

let now = 0;
beforeEach(() => {
  now = 0;
  vi.stubGlobal("self", {});
  vi.spyOn(performance, "now").mockImplementation(() => now);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const view = (x: number, width = 800) => ({ x, y: 0, width, height: width / 2 });

it("moves a name only with its land as the map pans, to past the edge of the view", () => {
  const { layer, drawn } = open();
  layer.draw(view(0));
  now = 1000;
  layer.draw(view(0));
  const start = drawn[0];
  for (let x = 0; x <= 450; x += 50) {
    layer.draw(view(x));
    expect(drawn).toEqual([{ ...start, x: expect.closeTo(start.x - x) }]);
  }
  // The view wraps around the world.
  layer.draw(view(-100));
  expect(drawn).toEqual([{ ...start, x: expect.closeTo(start.x + 100) }]);
});

it("never makes a name smaller as the map zooms in", () => {
  const { layer, drawn } = open();
  let last = 0;
  for (let width = 800; width > 250; width /= 1.1) {
    // From notch to notch, and after the change that each makes
    for (let frame = 0; frame < 4; frame++) {
      now += 100;
      layer.draw(view(300, width));
      if (drawn.length === 0) continue;
      expect(drawn.at(-1)!.size).toBeGreaterThanOrEqual(last - 0.001);
      last = drawn.at(-1)!.size;
    }
  }
  expect(last).toBe(28);
});

it("fades a name in and out when the names change", () => {
  const { layer, drawn } = open();
  layer.draw(view(0));
  now = 90;
  layer.draw(view(0));
  expect(drawn[0].alpha).toBeCloseTo(0.5);
  now = 1000;
  layer.draw(view(0));
  expect(drawn[0].alpha).toBe(1);

  layer.setNames({ names: [], locations: new Uint16Array() });
  layer.draw(view(0));
  now = 1090;
  layer.draw(view(0));
  expect(drawn[0].alpha).toBeCloseTo(0.5);
  now = 2000;
  layer.draw(view(0));
  expect(drawn).toEqual([]);
});

it("draws nothing while the names are hidden", () => {
  const { layer, drawn } = open();
  layer.draw(view(0));
  layer.setVisible(false);
  layer.draw(view(0));
  expect(drawn).toEqual([]);
});
