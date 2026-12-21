import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MapNameLayer } from "./nameLayer";

const WORLD = 1000;
const CELL = 10;

/** A canvas that gives the text drawn on it since it was cleared as its picture */
class FakeCanvas {
  width = 1;
  height = 1;
  private text = "";
  font = "";
  getContext = () => this;
  canvas = this;
  clearRect() {
    this.text = "";
  }
  strokeText() {}
  fillText(text: string) {
    this.text += text;
  }
  measureText = (text: string) => ({ width: text.length * 60 });
  getImageData = (_x: number, _y: number, width: number, height: number) => {
    now += cost;
    return { width, height, text: this.text };
  };
}

/** An atlas with room for one short name */
const ROOM_FOR_ONE = { width: 110, height: 110 };

type Drawn = { text: string; x: number; y: number; width: number; angle: number; alpha: number };

/** A map that has the labels of its next frame, with the text of their pictures */
function fakeMap() {
  const atlas: { x: number; y: number; width: number; height: number; text: string }[] = [];
  const drawn: Drawn[] = [];
  return {
    drawn,
    loads: () => atlas.length,
    loadLabel: (x: number, y: number, picture: ImageData) => {
      const { width, height, text } = picture as unknown as ImageData & { text: string };
      atlas.push({ x, y, width, height, text });
    },
    showLabels: (labels: Float32Array) => {
      drawn.length = 0;
      for (let i = 0; i < labels.length; i += 10) {
        const [x, y, width, , angle, alpha, left, top, across, down] = labels.subarray(i);
        // A label shows its picture inside the picture's clear edge, and the
        // letters of each picture drawn over that since.
        const own = atlas.findLastIndex((p) => p.x === left - 1 && p.y === top - 1);
        const text = atlas
          .slice(own)
          .filter((p) => p.x < left + across && left < p.x + p.width)
          .filter((p) => p.y < top + down && top < p.y + p.height)
          .map((p) => p.text)
          .join(" + ");
        drawn.push({ text, x, y, width, angle, alpha });
      }
    },
  };
}

const locationAt = (x: number, y: number) =>
  Math.floor(y / CELL) * (WORLD / CELL) + Math.floor(x / CELL);

/**
 * A map of square locations, with a realm on each of these parts of it. Land
 * that a realm has `"across"` a strait comes after its main piece.
 */
function open(
  realms: Record<string, (x: number, y: number) => boolean | "across"> = {
    France: (x, y) => x > 300 && x < 600 && y > 100 && y < 200,
  },
  atlas = { width: 2048, height: 2048 },
) {
  const points = new Uint32Array(0x10000 * 2).fill(0xffffffff);
  const [piece, across] = [new Map<string, number[]>(), new Map<string, number[]>()];
  for (const name in realms) [piece, across].forEach((land) => land.set(name, []));
  for (let y = CELL / 2; y < 500; y += CELL) {
    for (let x = CELL / 2; x < WORLD; x += CELL) {
      const id = locationAt(x, y);
      points.set([x, y], id * 2);
      for (const name in realms) {
        const on = realms[name](x, y);
        if (on) (on === "across" ? across : piece).get(name)!.push(id);
      }
    }
  }
  const { drawn, loads, ...map } = fakeMap();
  const frame = { width: 800, height: 400, scaleFactor: 1 };
  const layer = new MapNameLayer(frame, {
    points,
    worldWidth: WORLD,
    locationAt: (x: number, y: number) => {
      now += lookup;
      lookups++;
      return locationAt(x, y);
    },
    isWater: () => false,
    atlas,
    ...map,
  });
  const texts = Object.keys(realms);
  const names = {
    names: texts.map((text) => {
      const pieceCount = piece.get(text)!.length;
      return { text, locationCount: pieceCount + across.get(text)!.length, pieceCount };
    }),
    locations: Uint16Array.from(
      texts.flatMap((text) => [...piece.get(text)!, ...across.get(text)!]),
    ),
  };
  layer.setNames(names);
  return { layer, drawn, loads, names };
}

/** The land to the east of France */
const EAST: number[] = [];
for (let y = 105; y < 200; y += CELL) {
  for (let x = 605; x < 700; x += CELL) EAST.push(locationAt(x, y));
}

/** The names once France has the land to its east, which moves the best place for its name */
function withEast(names: ReturnType<typeof open>["names"]): typeof names {
  const count = names.names[0].locationCount + EAST.length;
  return {
    names: [{ text: "France", locationCount: count, pieceCount: count }],
    locations: Uint16Array.from([...names.locations, ...EAST]),
  };
}

let now = 0;
/** How long a picture takes to draw, in milliseconds */
let cost = 0;
/** How long placing a name takes for each point of land that it tests, in milliseconds */
let lookup = 0;
let lookups = 0;
beforeEach(() => {
  now = 0;
  cost = 0;
  lookup = 0;
  lookups = 0;
  vi.stubGlobal("self", {});
  vi.stubGlobal("OffscreenCanvas", FakeCanvas);
  vi.spyOn(performance, "now").mockImplementation(() => now);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const view = (x: number, width = 800) => ({ x, y: 0, width, height: width / 2 });

it("leaves a name in its place in the world as the map pans, to past the edge of the view", () => {
  const { layer, drawn } = open();
  layer.draw(view(0));
  now = 1000;
  layer.draw(view(0));
  const start = drawn[0];
  for (let x = 0; x <= 450; x += 50) {
    layer.draw(view(x));
    expect(drawn).toEqual([{ ...start, x: expect.closeTo(start.x) }]);
  }
});

it("shows both copies of a name that the edges of a view of the whole world cut", () => {
  const { layer, drawn } = open();
  layer.draw(view(0, WORLD));
  const [{ x }] = drawn;
  layer.draw(view(x - 10, WORLD));
  expect(drawn.map((label) => label.x)).toEqual([expect.closeTo(x), expect.closeTo(x + WORLD)]);
});

it("draws a name again in the new color of its land", () => {
  const { layer, loads } = open();
  layer.draw(view(0));
  layer.draw(view(50));
  expect(loads()).toBe(1);
  layer.setColors(new Uint32Array(0x10000).fill(0xff0000));
  layer.draw(view(50));
  expect(loads()).toBe(2);
});

it("keeps the names of a full atlas from one frame to the next", () => {
  const west = (x: number, y: number) => x > 100 && x < 400 && y > 100 && y < 200;
  const east = (x: number, y: number) => x > 600 && x < 900 && y > 100 && y < 200;
  const { layer, drawn, loads } = open({ Ur: west, Fu: east }, ROOM_FOR_ONE);
  for (let x = 0; x < 50; x += 10) {
    layer.draw(view(x, WORLD));
    expect(drawn.map((label) => label.text)).toEqual(["UR"]);
  }
  expect(loads()).toBe(1);
});

it("draws the names of a full atlas in each new color, with all of them in view", () => {
  const west = (x: number, y: number) => x > 100 && x < 400 && y > 100 && y < 200;
  const east = (x: number, y: number) => x > 600 && x < 900 && y > 100 && y < 200;
  // Room for the two names, and for one or no other
  for (const width of [330, 220]) {
    const { layer, drawn, loads } = open({ Ur: west, Fu: east }, { width, height: 110 });
    layer.draw(view(0, WORLD));
    for (const color of [0xffff00, 0x203040, 0xffff00]) {
      const before = loads();
      layer.setColors(new Uint32Array(0x10000).fill(color));
      for (let frame = 0; frame < 3; frame++) {
        now += 100;
        layer.draw(view(0, WORLD));
      }
      expect(loads()).toBeGreaterThanOrEqual(before + 2);
      expect(drawn.map((label) => label.text)).toEqual(["UR", "FU"]);
      const settled = loads();
      now += 100;
      layer.draw(view(0, WORLD));
      expect(loads()).toBe(settled);
    }
  }
});

it("gives the room of a full atlas to the first names after a new color", () => {
  const strip = (from: number) => (x: number, y: number) =>
    x > from && x < from + 300 && y > 100 && y < 200;
  // Room for two of the three names
  const { layer, drawn } = open(
    { Ur: strip(0), Fu: strip(330), Ox: strip(660) },
    { width: 220, height: 110 },
  );
  const colors = new Uint32Array(0x10000).fill(0x808080);
  // Only Fu, in the middle, changes color.
  for (let id = 0; id < colors.length; id++)
    if (id % 100 > 32 && id % 100 < 64) colors[id] = 0xffff00;
  for (const step of [null, colors]) {
    if (step) layer.setColors(step);
    for (let frame = 0; frame < 4; frame++) {
      now += 200;
      layer.draw(view(0, WORLD));
      expect(drawn.map((label) => label.text)).toEqual(["UR", "FU"]);
    }
  }
});

it("makes room in an atlas of replaced pictures for a name that comes", () => {
  const strip = (from: number) => (x: number, y: number) =>
    x > from && x < from + 300 && y > 100 && y < 200;
  // Room for three names
  const { layer, drawn, names } = open(
    { Ur: strip(0), Fu: strip(330), Ox: strip(660) },
    { width: 330, height: 110 },
  );
  const frames = () => {
    for (let frame = 0; frame < 4; frame++) {
      now += 200;
      layer.draw(view(0, WORLD));
    }
    return drawn.map((label) => label.text);
  };
  layer.setNames({ ...names, names: names.names.slice(0, 2) });
  expect(frames()).toEqual(["UR", "FU"]);
  // Only Ur, in the west, changes color.
  const colors = new Uint32Array(0x10000).fill(0x808080);
  for (let id = 0; id < colors.length; id++) if (id % 100 < 31) colors[id] = 0xffff00;
  layer.setColors(colors);
  expect(frames()).toEqual(["UR", "FU"]);
  layer.setNames(names);
  expect(frames()).toEqual(["UR", "FU", "OX"]);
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
      expect(drawn.at(-1)!.width).toBeGreaterThanOrEqual(last - 0.001);
      last = drawn.at(-1)!.width;
    }
  }
  expect(last).toBeGreaterThan(0);
});

it("fades a name in and out when the names change", () => {
  const { layer, drawn, names } = open();
  layer.draw(view(0));
  now = 90;
  layer.draw(view(0));
  expect(drawn[0].alpha).toBeCloseTo(0.5);
  now = 1000;
  layer.draw(view(0));
  expect(drawn[0].alpha).toBe(1);

  // The realm takes a new name.
  layer.setNames({ ...names, names: [{ ...names.names[0], text: "Gaul" }] });
  layer.draw(view(0));
  now = 1090;
  layer.draw(view(0));
  expect(drawn.map(({ text, alpha }) => [text, alpha])).toEqual([
    ["GAUL", expect.closeTo(0.5)],
    ["FRANCE", expect.closeTo(0.5)],
  ]);
  now = 2000;
  layer.draw(view(0));
  expect(drawn.map(({ text }) => text)).toEqual(["GAUL"]);
});

it("takes the names off at once for a snapshot, whose land is of another date", () => {
  const { layer, drawn, names } = open();
  layer.draw(view(0));
  // France leaves, and Gaul comes.
  layer.setNames({ ...names, names: [{ ...names.names[0], text: "Gaul" }] });
  now = 1000;
  layer.draw(view(0));
  layer.setNames({ names: [], locations: new Uint16Array() });
  now = 1050;
  layer.draw(view(0));
  expect(drawn).toEqual([]);
});

/** A face for the names, and a function that loads it */
function face() {
  const faces: (() => void)[] = [];
  vi.stubGlobal("self", { fonts: new Set() });
  vi.stubGlobal(
    "FontFace",
    class {
      load = () => new Promise<void>((resolve) => faces.push(resolve));
    },
  );
  return async () => {
    for (const loaded of faces) loaded();
    await new Promise((resolve) => setTimeout(resolve));
  };
}

it("draws the names again in the face once it loads", async () => {
  const load = face();
  const { layer, loads } = open();
  layer.draw(view(0));
  expect(loads()).toBe(1);
  await load();
  now = 1000;
  layer.draw(view(0));
  expect(loads()).toBe(2);
});

it("never shows a name in the letters of a picture drawn over its last one", async () => {
  // A picture takes more than the share of a frame for them.
  cost = 11;
  let em = 60;
  vi.stubGlobal(
    "OffscreenCanvas",
    class extends FakeCanvas {
      override measureText = (text: string) => ({ width: text.length * em });
    },
  );
  const load = face();
  // Names with room to grow, so that they keep their places and sizes
  const realm = (from: number) => (x: number, y: number) =>
    x > from && x < from + 100 && y > 100 && y < 200;
  const { layer, drawn } = open({ Altmark: realm(20), Neumark: realm(140), Havel: realm(260) });
  const frames = (count: number) =>
    Array.from({ length: count }, () => {
      now += 100;
      layer.draw(view(0));
      return drawn.map((label) => label.text);
    });
  frames(4);
  // The face has wider letters, so each new picture reaches over the start of the next old one.
  em = 66;
  await load();
  expect(frames(4)).toEqual([
    ["Altmark", "Havel"],
    ["Altmark", "Neumark"],
    ["Altmark", "Neumark", "Havel"],
    ["Altmark", "Neumark", "Havel"],
  ]);
});

/** An image for the names, and the text on it with its place and ink */
function image() {
  const at = { x: 0, y: 0 };
  const written: { text: string; x: number; y: number; ink: string }[] = [];
  const ctx = Object.assign(new FakeCanvas(), {
    fillStyle: "",
    save() {},
    restore: () => Object.assign(at, { x: 0, y: 0 }),
    translate: (x: number, y: number) => Object.assign(at, { x, y }),
    rotate() {},
    fillText: (text: string) => written.push({ text, ...at, ink: ctx.fillStyle }),
  });
  return { ctx: ctx as unknown as OffscreenCanvasRenderingContext2D, written };
}

it("draws the names on an image of the world, on both sides of its edge", () => {
  const { layer } = open({
    France: (x, y) => x > 300 && x < 600 && y > 100 && y < 200,
    Aleut: (x, y) => (x < 100 || x > 900) && y > 300 && y < 400,
  });
  // France is blue, and the Aleut land, in the south, is red.
  layer.setColors(new Uint32Array(0x10000).fill(0x0000ff).fill(0xff0000, 3000));
  const { ctx, written } = image();
  // Each ink has the hue of its land, one paler and one darker.
  const [BLUE, RED] = [/^rgba\((\d+), \1, 255, 1\)$/, /^rgba\(\d+, 0, 0, 1\)$/].map((ink) =>
    expect.stringMatching(ink),
  );
  layer.drawImage(ctx, view(0, WORLD), 0.5);
  expect(written).toEqual([
    { text: "FRANCE", x: expect.closeTo(225, -1), y: expect.closeTo(75, -1), ink: BLUE },
    { text: "Aleut", x: expect.closeTo(0, -1), y: expect.closeTo(175, -1), ink: RED },
    { text: "Aleut", x: expect.closeTo(500, -1), y: expect.closeTo(175, -1), ink: RED },
  ]);
});

it("keeps a name in its place in a film as its land changes a little", () => {
  const { layer, names } = open();
  const { ctx, written } = image();
  // The film shows a part of the world.
  const frame = { x: 200, y: 50, width: 500, height: 250 };
  const last = layer.drawImage(ctx, frame, 1);
  // The names go from the map, but not from the film.
  layer.setVisible(false);
  layer.draw(view(0));
  const [{ x, y }] = written;
  expect([x, y]).toEqual([expect.closeTo(245), expect.closeTo(95)]);
  layer.setNames(withEast(names));
  layer.drawImage(ctx, frame, 1, last);
  expect([written[1].x, written[1].y]).toEqual([x, y]);
  // Without its last place, the name moves with the middle of its land.
  layer.drawImage(ctx, frame, 1);
  expect(written[2].x).toBeGreaterThan(x);
});

it("draws nothing while the names are hidden", () => {
  const { layer, drawn } = open();
  layer.draw(view(0));
  layer.setVisible(false);
  now = 1000;
  layer.draw(view(0));
  expect(drawn).toEqual([]);
});

it("makes room in a full atlas for the names that come into view", () => {
  const west = (x: number, y: number) => x > 100 && x < 400 && y > 100 && y < 200;
  const east = (x: number, y: number) => x > 600 && x < 900 && y > 100 && y < 200;
  const { layer, drawn } = open({ Ur: west, Fu: east }, ROOM_FOR_ONE);
  for (const [x, text] of [
    [0, "UR"],
    [500, "FU"],
    [0, "UR"],
  ] as const) {
    layer.draw(view(x, 450));
    expect(drawn.map((label) => label.text)).toEqual([text]);
    now += 1000;
  }
});

/** Two realms too small for their names at the size of the largest letters */
const SMALL = {
  Mecklenburg: (x: number, y: number) => x > 20 && x < 120 && y > 100 && y < 200,
  Brandenburg: (x: number, y: number) => x > 140 && x < 240 && y > 100 && y < 200,
};

it("draws again only the names whose letters change size as the map zooms", () => {
  const { layer, loads } = open({
    ...SMALL,
    France: (x, y) => x > 300 && x < 600 && y > 100 && y < 200,
  });
  layer.draw(view(0));
  expect(loads()).toBe(3);
  now = 1000;
  // France has the largest letters before and after.
  layer.draw(view(0, 533));
  expect(loads()).toBe(5);
});

it("shows a name in its last picture until a later frame draws its new one", () => {
  // A picture takes more than the share of a frame for them.
  cost = 11;
  const { layer, drawn, loads } = open(SMALL);
  const frame = (width: number, wait: number) => {
    now += wait;
    layer.draw(view(0, width));
    return drawn.map((label) => label.text);
  };
  frame(800, 0);
  expect(frame(800, 100)).toEqual(["Mecklenburg", "Brandenburg"]);
  // A zoom grows the letters, and a zoom back shrinks them before Brandenburg has its new picture.
  expect(frame(533, 1000)).toEqual(["Mecklenburg", "Brandenburg"]);
  expect(frame(800, 200)).toEqual(["Mecklenburg", "Brandenburg"]);
  expect(loads()).toBe(4);
});

it("shows the names in their old colors until the new ones are drawn", () => {
  cost = 11;
  const { layer, drawn, loads } = open(SMALL);
  layer.draw(view(0));
  now += 100;
  layer.draw(view(0));
  for (const color of [0xff0000, 0x00ff00]) {
    layer.setColors(new Uint32Array(0x10000).fill(color));
    now += 100;
    layer.draw(view(0));
    expect(drawn.map((label) => label.text)).toEqual(["Mecklenburg", "Brandenburg"]);
  }
  expect(loads()).toBe(4);
});

it("draws fewer new pictures in a frame while the map moves", () => {
  cost = 3;
  const { layer, loads } = open({
    ...SMALL,
    France: (x, y) => x > 300 && x < 600 && y > 100 && y < 200,
  });
  // The first frame moves to the view.
  layer.draw(view(0));
  expect(loads()).toBe(2);
  now += 100;
  layer.draw(view(0));
  expect(loads()).toBe(3);
  // New colors make each name due for a new picture.
  layer.setColors(new Uint32Array(0x10000).fill(0xff0000));
  layer.draw(view(0));
  expect(loads()).toBe(6);
  layer.setColors(new Uint32Array(0x10000).fill(0x00ff00));
  layer.draw(view(10));
  expect(loads()).toBe(8);
});

it("draws the pictures of placed names in what a placement leaves of a frame", () => {
  // Each name takes the whole of a frame to place.
  lookup = 20;
  cost = 1;
  const { layer, loads } = open(SMALL);
  for (let frame = 0; frame < 20; frame++) {
    const [looked, loaded] = [lookups, loads()];
    now += 100;
    layer.draw(view(0));
    expect(lookups > looked && loads() > loaded).toBe(false);
  }
  expect(loads()).toBe(2);
});

it("changes the map for the names alone only every few frames", () => {
  const { layer, drawn } = open();
  layer.draw(view(0));
  now = 10;
  layer.draw(view(0));
  expect(drawn[0].alpha).toBe(0);
  now = 30;
  layer.draw(view(0));
  expect(drawn[0].alpha).toBeCloseTo(30 / 180);
  // A moving map changes with each frame anyway.
  now = 40;
  layer.draw(view(10));
  expect(drawn[0].alpha).toBeCloseTo(40 / 180);
});

it("keeps a name in its place as its land changes a little, as over a step of the timeline", () => {
  const { layer, drawn, names } = open();
  layer.draw(view(0));
  now += 1000;
  layer.draw(view(0));
  const [{ x }] = drawn;
  layer.setNames(withEast(names));
  now += 1000;
  layer.draw(view(0));
  now += 1000;
  layer.draw(view(0));
  expect(drawn.map((name) => name.x)).toEqual([x]);
});

it("draws a name that keeps its place again in the color of its new land", () => {
  const { layer, drawn, loads, names } = open();
  const colors = new Uint32Array(0x10000).fill(0xffffff);
  layer.setColors(colors);
  layer.draw(view(0));
  now += 1000;
  layer.draw(view(0));
  const [{ x }] = drawn;
  const before = loads();
  // A step of the timeline gives France dark land to its east.
  const step = colors.slice();
  for (const id of EAST) step[id] = 0x000000;
  layer.setColors(step);
  layer.setNames(withEast(names));
  now += 1000;
  layer.draw(view(0));
  now += 1000;
  layer.draw(view(0));
  expect(drawn.map((name) => name.x)).toEqual([x]);
  expect(loads()).toBe(before + 1);
});

it("draws again only the names whose colors change", () => {
  const { layer, drawn, loads } = open(SMALL);
  const colors = new Uint32Array(0x10000).fill(0x203040);
  layer.setColors(colors);
  layer.draw(view(0));
  now += 1000;
  layer.draw(view(0));
  const before = loads();
  // A step of the timeline that colors other land
  layer.setColors(colors.slice().fill(0xffff00, 0, 10));
  now += 1000;
  layer.draw(view(0));
  expect(loads()).toBe(before);
  expect(drawn).toHaveLength(2);
  layer.setColors(new Uint32Array(0x10000).fill(0xffff00));
  now += 1000;
  layer.draw(view(0));
  expect(loads()).toBe(before + 2);
});

it("places names that come with every frame, as on a playing timeline", () => {
  // Each look at the clock takes a millisecond, so placing ten realms takes frames.
  vi.spyOn(performance, "now").mockImplementation(() => now++);
  const realms = Object.fromEntries(
    Array.from({ length: 10 }, (_, n) => [
      `R${n}`,
      (x: number, y: number) => x > n * 90 && x < n * 90 + 80 && y > 100 && y < 200,
    ]),
  );
  const { layer, drawn, names } = open(realms);
  for (let step = 0; step < 100; step++) {
    layer.setNames({
      ...names,
      names: names.names.map((name) => ({ ...name, text: `${name.text}.${step}` })),
    });
    now += 16;
    layer.draw(view(0, WORLD));
  }
  expect(drawn.some(({ text }) => !/^R\d$/.test(text))).toBe(true);

  // A snapshot in the middle of a placement keeps the names of the save off.
  const frames = (count: number) => {
    for (let frame = 0; frame < count; frame++) {
      now += 16;
      layer.draw(view(0, WORLD));
    }
  };
  frames(30);
  layer.setNames(names);
  frames(1);
  layer.setNames({ names: [], locations: new Uint16Array() });
  frames(8);
  expect(drawn).toEqual([]);
});

it("leans a name along the main piece of its land, and not the land across a strait", () => {
  // Two short strips that climb to the right, far apart. Together they run
  // steeply from one to the other.
  const strip = (x: number, y: number, at: number) =>
    x > 200 && x < 360 && Math.abs(y - (at - x / 2)) < 15;
  const { layer, drawn } = open({
    Naples: (x, y) => strip(x, y, 480) || (strip(x, y, 230) && "across"),
  });
  for (let frame = 0; frame < 20; frame++) {
    now += 16;
    layer.draw(view(0, WORLD));
  }
  expect(drawn).toHaveLength(1);
  expect(drawn[0].angle).toBeCloseTo(Math.atan(-1 / 2), 1);
});

it("draws the names again at a new pixel ratio", () => {
  const { layer, loads } = open();
  layer.draw(view(0));
  // The window moves to a screen with denser pixels than the pictures have.
  layer.resize({ width: 2400, height: 1200, scaleFactor: 3 });
  layer.draw(view(0));
  expect(loads()).toBe(2);
});

it("does not place the names again for one notch of zoom out and back", () => {
  const { layer } = open();
  layer.draw(view(0));
  const placed = lookups;
  for (const width of [830, 800, 830, 800]) {
    now += 1000;
    layer.draw(view(0, width));
  }
  expect(lookups).toBe(placed);
});
