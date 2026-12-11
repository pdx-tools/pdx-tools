import { describe, expect, it } from "vitest";
import { placeNames, realmShape, realmSpots } from "./atlas";
import type { PlacedName, RealmName } from "./atlas";

const WORLD = 1000;
const measure = (text: string, capitals: boolean) => text.length * (capitals ? 0.82 : 0.56);

/** Points as the `[x, y]` pairs that a shape reads */
const flat = (points: { x: number; y: number }[]) =>
  Float64Array.from(points.flatMap((p) => [p.x, p.y]));

const CELL = 10;
const locationAt = (x: number, y: number) => {
  const column = Math.floor((((x % WORLD) + WORLD) % WORLD) / CELL);
  return Math.floor(y / CELL) * (WORLD / CELL) + column;
};

/** A realm on a map whose locations are squares, with land where `has` says so */
function realm(text: string, has: (x: number, y: number) => boolean): RealmName {
  const points: { x: number; y: number }[] = [];
  for (let y = CELL / 2; y < 500; y += CELL) {
    for (let x = CELL / 2; x < WORLD; x += CELL) if (has(x, y)) points.push({ x, y });
  }
  const land = Uint16Array.from(points, (p) => locationAt(p.x, p.y));
  const shape = realmShape(flat(points), WORLD)!;
  return { key: text, text, land, shape, spots: realmSpots(shape, flat(points), WORLD) };
}

const box = (x: number, y: number, width: number, height: number) => (px: number, py: number) =>
  px > x && px < x + width && py > y && py < y + height;

const place = (names: RealmName[], scale = 1) =>
  placeNames(names, scale, WORLD, locationAt, measure);

/** The share of the letters of a name that are on its land */
function onLand(name: PlacedName): number {
  const own = new Set(name.realm.land);
  const width = measure(name.realm.text, name.capitals) * name.size;
  const at = Array.from({ length: 21 }, (_, i) => (i / 20 - 0.5) * width);
  const on = at.filter((d) =>
    own.has(locationAt(name.x + d * Math.cos(name.angle), name.y + d * Math.sin(name.angle))),
  );
  return on.length / at.length;
}

describe("realmShape", () => {
  it("reads a realm across the edge of the map as one realm", () => {
    const shape = realmShape(
      flat([
        { x: 995, y: 10 },
        { x: 5, y: 10 },
      ]),
      WORLD,
    );
    expect(shape?.major).toBeLessThan(20);
  });

  it("cuts a wide body at its gap, and not through its land", () => {
    const line = Array.from({ length: 71 }, (_, i) => ({ x: i * 10, y: 100 }));
    const cluster = Array.from({ length: 60 }, (_, i) => ({ x: i % 20, y: 100 + (i % 3) }));
    const shape = realmShape(flat([...line, ...cluster]), WORLD);
    expect(shape?.major).toBeLessThan(750);
  });

  it("has no shape without points", () => {
    expect(realmShape(new Float64Array(), WORLD)).toBeNull();
  });
});

describe("placeNames", () => {
  it("sets a large realm in capitals, larger than any name in title case", () => {
    const [russia, bar] = place([
      realm("Russia", box(100, 100, 300, 100)),
      realm("Bar", box(600, 100, 60, 40)),
    ]);
    expect([russia.capitals, bar.capitals]).toEqual([true, false]);
    expect(russia.size).toBeGreaterThan(bar.size);
  });

  it("names a small realm once the map is near enough", () => {
    const duchy = realm("Netherlands", box(100, 100, 50, 30));
    expect(place([duchy])).toEqual([]);
    expect(place([duchy], 4)).toHaveLength(1);
  });

  it("stands on its own land, also when the middle of the land is too thin", () => {
    // Two wide ends that a narrow neck joins
    const ends = (x: number, y: number) =>
      box(100, 100, 120, 100)(x, y) || box(380, 100, 120, 100)(x, y);
    const [placed] = place([
      realm("Castile", (x, y) => ends(x, y) || box(220, 140, 160, 10)(x, y)),
      realm("Sea", (x, y) => box(220, 100, 160, 40)(x, y)),
    ]);
    expect(placed.realm.text).toBe("Castile");
    expect(onLand(placed)).toBeGreaterThanOrEqual(0.8);
  });

  it("lets the earlier name win where two do not fit", () => {
    const north = realm("England", box(100, 100, 80, 10));
    const south = realm("Scotland", box(100, 110, 80, 10));
    expect(place([north, south]).map((p) => p.realm.text)).toEqual(["England"]);
  });

  it("keeps names apart across the edge of the map", () => {
    const west = realm("Aleut", (x, y) => (x > 960 || x < 40) && box(0, 100, WORLD, 20)(x, y));
    const east = realm("Koryak", box(40, 100, 40, 20));
    const placed = place([west, east], 2);
    const [a, b] = placed.map((p) => {
      const half = (measure(p.realm.text, p.capitals) * p.size) / 2;
      const x = p.x > WORLD / 2 ? p.x - WORLD : p.x;
      return [x - half, x + half];
    });
    if (b) expect(a[1] <= b[0] || b[1] <= a[0]).toBe(true);
    expect(placed[0].realm.text).toBe("Aleut");
  });

  it("leans a name along its land, upright and never steeply", () => {
    // A band that climbs steeply to the left as it goes down
    const [placed] = place([realm("Chile", (x, y) => Math.abs(x - 300 + y * 0.4) < 40)], 2);
    expect(Math.abs(placed.angle)).toBeGreaterThan(0.1);
    expect(Math.abs(placed.angle)).toBeLessThanOrEqual(Math.PI / 5);
  });
});
