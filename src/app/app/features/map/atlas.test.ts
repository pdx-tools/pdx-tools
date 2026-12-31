import { describe, expect, it } from "vitest";
import { placeNamesNow, realmShape, realmSpots } from "./atlas";
import type { NamedMap, PlacedName, RealmName } from "./atlas";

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

/** Water on each location whose middle is not on this land */
const seaAround = (land: (x: number, y: number) => boolean) => (id: number) => {
  const columns = WORLD / CELL;
  return !land((id % columns) * CELL + CELL / 2, Math.floor(id / columns) * CELL + CELL / 2);
};

function place(
  names: RealmName[],
  scale = 1,
  isWater: NamedMap["isWater"] = () => false,
  last?: Map<string, PlacedName>,
) {
  return placeNamesNow(names, scale, { worldWidth: WORLD, locationAt, isWater }, measure, last);
}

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

  it("keeps the first and last letters of a long name on its land", () => {
    // So long that its ends alone can be off the land and the rest of it is still enough on it
    const [placed] = place([realm("Holy Roman Empire", box(100, 100, 150, 30))], 2);
    const own = new Set(placed.realm.land);
    const width = measure(placed.realm.text, placed.capitals) * placed.size;
    for (const end of [-0.5, 0.5]) {
      const [x, y] = [Math.cos(placed.angle), Math.sin(placed.angle)].map((d) => end * width * d);
      expect(own.has(locationAt(placed.x + x, placed.y + y))).toBe(true);
    }
  });

  it("sets leaning names on two long realms side by side at their full size", () => {
    // Two parallel strips, whose leaning names are apart, but the upright bounds of them are not
    const strip = (by: number) => (x: number, y: number) =>
      x > 100 && x < 400 && Math.abs(y - (100 + 0.7 * (x - 100) + by)) < 15;
    const lusatia = realm("Lusatiamark", strip(50));
    const [alone] = place([lusatia]);
    const [, beside] = place([realm("Sudetenland", strip(0)), lusatia]);
    expect(beside.angle).not.toBe(0);
    expect(beside.size).toBe(alone.size);
    // Nearer, where the letters of the two would cross, it stands elsewhere or smaller.
    const nearer = realm("Lusatiamark", strip(30));
    const [, crossing] = place([realm("Sudetenland", strip(0)), nearer]);
    expect(crossing).not.toEqual(place([nearer])[0]);
  });

  it("keeps a name in its last place while it still fits there", () => {
    const pomerania = realm("Pomerania", box(100, 100, 300, 60));
    const [placed] = place([pomerania]);
    const was = { ...placed, x: placed.x - 20 };
    expect(place([pomerania], 1, undefined, new Map([["Pomerania", was]]))).toEqual([was]);
    // Off its land, it takes its best place again.
    const off = { ...placed, x: placed.x + 400 };
    expect(place([pomerania], 1, undefined, new Map([["Pomerania", off]]))).toEqual([placed]);
  });

  it("places a name afresh at another size than that of its last place", () => {
    const pomerania = realm("Pomerania", box(100, 100, 300, 60));
    const [placed] = place([pomerania]);
    // Its letters were smaller there, as before its land grew.
    const was = { ...placed, x: placed.x - 20, size: placed.size * 0.8 };
    expect(place([pomerania], 1, undefined, new Map([["Pomerania", was]]))).toEqual([placed]);
  });

  it("leaves a lean that its land no longer has", () => {
    // Too compact to lean, so its name is upright.
    const saxony = realm("Saxony", box(100, 100, 120, 100));
    const [upright] = place([saxony]);
    expect(upright.angle).toBe(0);
    const leaning = new Map([["Saxony", { ...upright, angle: Math.PI / 5 }]]);
    expect(place([saxony], 1, undefined, leaning)).toEqual([upright]);
  });

  it("leaves the last place of a later name to it, unless it would go itself", () => {
    const meissen = realm("Meissen", box(600, 100, 60, 60));
    const held = (on: PlacedName) => new Map([["Meissen", { ...place([meissen])[0], ...on }]]);
    // Meissen's name was on land that Saxony has now, where Saxony's name would go.
    const saxony = realm("Saxony", box(100, 100, 400, 60));
    const [fresh] = place([saxony, meissen]);
    const [aside] = place([saxony, meissen], 1, undefined, held(fresh));
    expect(aside.realm).toBe(saxony);
    expect(aside.x).not.toBe(fresh.x);
    // A name that showed takes the place when it has no other.
    const anhalt = realm("Anhalt", box(100, 100, 80, 30));
    const [only] = place([anhalt]);
    expect(place([anhalt, meissen], 1, undefined, held(only))[0].realm).not.toBe(anhalt);
    const last = new Map([...held(only), ["Anhalt", only]]);
    expect(place([anhalt, meissen], 1, undefined, last)[0]).toEqual(only);
  });

  it("keeps showing a major name that falls a few places", () => {
    const others = Array.from({ length: 20 }, (_, i) =>
      realm(`R${i}`, box(20 + (i % 10) * 90, 300 + Math.floor(i / 10) * 60, 60, 40)),
    );
    // A third of its land is another's, so that only a major name shows on it.
    const poland = realm(
      "Wielkopolska",
      (x, y) => box(400, 100, 150, 20)(x, y) && Math.floor(x / CELL) % 3 !== 0,
    );
    const major = place([...others.slice(1), poland]).find((name) => name.realm === poland);
    expect(major).toBeDefined();
    expect(place([...others, poland]).map((name) => name.realm)).not.toContain(poland);
    const last = new Map([["Wielkopolska", major!]]);
    expect(place([...others, poland], 1, undefined, last)).toContainEqual(major);
  });

  it("lets the earlier name win where two do not fit", () => {
    const north = realm("England", box(100, 100, 80, 10));
    const south = realm("Scotland", box(100, 110, 80, 10));
    expect(place([north, south]).map((p) => p.realm.text)).toEqual(["England"]);
  });

  it("keeps names apart across the edge of the map", () => {
    const west = realm("Aleut", (x, y) => (x > 940 || x < 10) && box(0, 100, WORLD, 20)(x, y));
    const east = realm("Koryak", box(0, 100, 30, 20));
    const [alone] = place([east], 2);
    const [, beside] = place([west, east], 2);
    expect(beside.size).toBeLessThan(alone.size);
  });

  it("crosses water between two ends on its land, as over a strait", () => {
    const shores = (x: number, y: number) =>
      box(100, 100, 100, 100)(x, y) || box(250, 100, 100, 100)(x, y);
    const isWater = seaAround(shores);
    const denmark = realm("Denmark", shores);
    const [wet] = place([denmark], 1, isWater);
    expect(wet.size).toBeGreaterThan(place([denmark])[0].size);
    // An island gains nothing, because a name ends on its land.
    const island = realm("Gotlandsholm", box(100, 100, 100, 100));
    expect(place([island], 1, isWater)).toEqual(place([island]));
  });

  it("reaches over water for at most a third of its letters", () => {
    // A coast around a bay, which a name of the coast can span
    const coast = (x: number, y: number) =>
      box(100, 100, 400, 20)(x, y) || box(100, 120, 40, 200)(x, y) || box(460, 120, 40, 200)(x, y);
    const isWater = seaAround(coast);
    // Over the bay, the line of letters below would be all water.
    const trebizond = realm("Trebizondopolis", coast);
    expect(place([trebizond], 1, isWater)).toEqual(place([trebizond]));
  });

  it("shows a major name over a wide strait as it would off its land", () => {
    const shores = (x: number, y: number) =>
      box(100, 100, 20, 20)(x, y) || box(170, 100, 20, 20)(x, y);
    const isWater = seaAround(shores);
    // Its one spot is over the strait, where it fits only at its smallest, half on the water.
    const middle = { x: 145, y: 110 };
    const schleswig = {
      ...realm("Schleswigland", shores),
      shape: { center: middle, major: 120, minor: 20, angle: 0 },
      spots: [middle],
    };
    const [dry] = place([schleswig]);
    expect(dry.size).toBe(11);
    expect(place([schleswig], 1, isWater)).toEqual([dry]);
  });

  it("stands on its land where it fits, before it crosses water", () => {
    // Two shores alike, whose middle is the strait
    const shores = (x: number, y: number) =>
      box(100, 100, 300, 60)(x, y) || box(440, 100, 300, 60)(x, y);
    const isWater = seaAround(shores);
    const [placed] = place([realm("Denmark", shores)], 1, isWater);
    expect(onLand(placed)).toBe(1);
  });

  it("leans a name along its land, upright and never steeply", () => {
    // A band that climbs steeply to the left as it goes down
    const [placed] = place([realm("Chile", (x, y) => Math.abs(x - 300 + y * 0.4) < 40)], 2);
    expect(Math.abs(placed.angle)).toBeGreaterThan(0.1);
    expect(Math.abs(placed.angle)).toBeLessThanOrEqual(Math.PI / 5);
  });
});

describe("placeNames, by the kind of name", () => {
  it("keeps a place in one size at each zoom, and other names clear of it", () => {
    const land = realm("Russia", box(100, 100, 600, 300));
    const { center } = land.shape;
    const city = { ...realm("Stalingrad", box(center.x - 6, center.y - 6, 12, 12)), isPlace: true };
    for (const scale of [1, 4]) {
      const [placed, name] = place([city, land], scale);
      expect(placed.size * scale).toBe(14);
      expect(name.realm.text).toBe("Russia");
      expect(Math.abs(name.y - placed.y) * scale).toBeGreaterThan(20);
    }
  });

  it("sets the name of land that is not the subject small", () => {
    const land = realm("Sweden", box(100, 100, 600, 300));
    const [loud] = place([land]);
    const [quiet] = place([{ ...land, isQuiet: true }]);
    expect(quiet.size).toBeLessThan(loud.size * 0.6);
  });
});
