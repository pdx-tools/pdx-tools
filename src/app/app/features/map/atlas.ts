/**
 * Names set on the land as an atlas sets them: along a realm's long axis,
 * sized by its extent, upright, and the most important name first.
 */

export type WorldPoint = { x: number; y: number };

/** The shape of a realm in world units */
export type RealmShape = {
  center: WorldPoint;
  /** The length along the long axis, and across it */
  major: number;
  minor: number;
  /** The slope of the long axis, in radians */
  angle: number;
};

/** The remainder of a division, which is never negative */
export const modulo = (value: number, by: number) => ((value % by) + by) % by;

/**
 * The value at `q` of the way up the values, which this reorders. A partial
 * sort finds it, because a full sort costs more on a large realm.
 */
function quantile(values: Float64Array, q: number): number {
  const k = Math.min(values.length - 1, Math.max(0, Math.round((values.length - 1) * q)));
  let [low, high] = [0, values.length - 1];
  while (low < high) {
    const pivot = values[(low + high) >> 1];
    let [i, j] = [low, high];
    while (i <= j) {
      while (values[i] < pivot) i++;
      while (values[j] > pivot) j--;
      if (i <= j) {
        [values[i], values[j]] = [values[j], values[i]];
        i++;
        j--;
      }
    }
    if (k <= j) high = j;
    else if (k >= i) low = i;
    else break;
  }
  return values[k];
}

/**
 * The shape of a realm from the middles of the locations of one piece of its
 * land, given as `[x, y]` pairs. The outer 5% on each side go, so that a long
 * arm does not stretch a name.
 */
export function realmShape(points: Float64Array, worldWidth: number): RealmShape | null {
  if (points.length === 0) return null;
  const middle = landMiddle(points, worldWidth);
  const count = points.length / 2;
  const xs = new Float64Array(count);
  const ys = new Float64Array(count);
  for (let n = 0; n < count; n++) {
    let x = points[n * 2] - middle;
    x -= Math.round(x / worldWidth) * worldWidth;
    xs[n] = x;
    ys[n] = points[n * 2 + 1];
  }

  const [sortedX, sortedY] = [xs.slice(), ys.slice()];
  const [xLow, xHigh] = [quantile(sortedX, 0.05), quantile(sortedX, 0.95)];
  const [yLow, yHigh] = [quantile(sortedY, 0.05), quantile(sortedY, 0.95)];
  const core = new Uint32Array(count);
  let size = 0;
  for (let n = 0; n < count; n++) {
    if (xs[n] >= xLow && xs[n] <= xHigh && ys[n] >= yLow && ys[n] <= yHigh) core[size++] = n;
  }
  const body = size > 0 ? core.subarray(0, size) : Uint32Array.from(xs.keys());

  let [meanX, meanY] = [0, 0];
  for (const n of body) {
    meanX += xs[n];
    meanY += ys[n];
  }
  meanX /= body.length;
  meanY /= body.length;
  let [xx, yy, xy] = [0, 0, 0];
  for (const n of body) {
    const [dx, dy] = [xs[n] - meanX, ys[n] - meanY];
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  }
  const angle = 0.5 * Math.atan2(2 * xy, xx - yy);
  const [cosA, sinA] = [Math.cos(angle), Math.sin(angle)];
  let [alongLow, alongHigh, acrossLow, acrossHigh] = [Infinity, -Infinity, Infinity, -Infinity];
  // The name stands on the realm's own land, and not on a sea that the realm surrounds.
  let nearest = body[0];
  let nearestDistance = Infinity;
  for (const n of body) {
    const [dx, dy] = [xs[n] - meanX, ys[n] - meanY];
    const along = dx * cosA + dy * sinA;
    const across = -dx * sinA + dy * cosA;
    alongLow = Math.min(alongLow, along);
    alongHigh = Math.max(alongHigh, along);
    acrossLow = Math.min(acrossLow, across);
    acrossHigh = Math.max(acrossHigh, across);
    const distance = dx * dx + dy * dy;
    if (distance < nearestDistance) {
      nearest = n;
      nearestDistance = distance;
    }
  }
  return {
    center: {
      x: modulo(xs[nearest] + middle, worldWidth),
      y: ys[nearest],
    },
    // One location has no extent, so it gets the room of one location.
    major: Math.max(alongHigh - alongLow, worldWidth / 1200),
    minor: Math.max(acrossHigh - acrossLow, worldWidth / 2400),
    angle,
  };
}

/** The world is cut into this many columns to find the gap in a piece of land */
const COLUMNS = 90;

/**
 * The x that the land is read around. The world wraps, so the land is cut
 * where it has the widest gap of empty columns, and read from the far side
 * of that gap.
 */
function landMiddle(points: Float64Array, worldWidth: number): number {
  const cell = worldWidth / COLUMNS;
  const filled = new Uint8Array(COLUMNS);
  for (let i = 0; i < points.length; i += 2) {
    filled[modulo(Math.floor(points[i] / cell), COLUMNS)] = 1;
  }
  let [gapStart, gapLength, run] = [-1, 0, 0];
  // Two passes over the columns find a gap that wraps past the last column.
  for (let n = 0; n < COLUMNS * 2; n++) {
    run = filled[n % COLUMNS] ? 0 : run + 1;
    if (run > gapLength && run <= COLUMNS) [gapStart, gapLength] = [n - run + 1, run];
  }
  // A body around the whole world has no gap, and is read from its first column.
  const cut = gapStart < 0 ? 0 : (gapStart + gapLength / 2) * cell;
  return cut + worldWidth / 2;
}

/** A name, the land that it names, and where on the land it can stand */
export type RealmName = {
  /** Tells the name from the others, also after the land changes */
  key: string;
  text: string;
  /** Color ids */
  land: Uint16Array;
  shape: RealmShape;
  /** The places to try, the best first, in world units */
  spots: readonly WorldPoint[];
  isQuiet?: boolean;
  isPlace?: boolean;
};

/** A name on the map, in world units, so that it pans and zooms with its land */
export type PlacedName = {
  realm: RealmName;
  x: number;
  y: number;
  size: number;
  /** Radians */
  angle: number;
  /** A large realm is set in spaced capitals */
  capitals: boolean;
};

/** The width of a text in ems, at a font size of 1 */
export type MeasureText = (text: string, capitals: boolean) => number;

/** Capitals have this much space after each letter, in ems */
export const CAPITAL_SPACING = 0.14;

const MIN_SIZE = 11;
/** The largest letters: capitals for a large realm, and title case below their size */
export const MAX_SIZE = 28;
export const CAPITALS_FROM = 18;
/** The largest letters of a quiet name */
const QUIET_SIZE = 14;
/** The letters of a place, and the height of a place with its dot in ems */
export const PLACE_SIZE = 14;
export const PLACE_LINE = 3;
/** Each smaller size that a name tries, as a share of the last */
export const SIZE_STEP = 0.8;
/** A realm this long on screen, in pixels, can have its name in capitals */
const CAPITALS_REALM = 100;
/** A name leans only when its realm is clearly long, and never steeply */
const MAX_LEAN = Math.PI / 5;
const LONG_REALM = 1.5;
/** A name keeps its place while its land leans less than this far from it, in radians */
const KEPT_LEAN = 0.1;
/** The space that each name keeps around it, so that two names never touch */
const NAME_GAP = 4;
/** The share of a name that can be off its land, as over a border */
const OFF_LAND = 0.2;
/** The share of a name that can be over water between two ends of it on its land */
const OVER_WATER = 1 / 3;
/** This many of the first names, at their smallest, can be further off their land than not show */
const MAJORS = 20;
const MAJOR_OFF_LAND = 0.5;
/** A name that shows stays one of the first until this many come before it, so that it does not come and go */
const MAJORS_KEPT = 25;
/** The places on its land that a name tries */
const SPOTS = 24;

/** The places for a name on land with these points: the middle, then around it. */
export function realmSpots(
  shape: RealmShape,
  points: Float64Array,
  worldWidth: number,
): WorldPoint[] {
  const { center } = shape;
  const others: (WorldPoint & { far: number })[] = [];
  for (let i = 0; i < points.length; i += 2) {
    const [x, y] = [points[i], points[i + 1]];
    let dx = x - center.x;
    dx -= Math.round(dx / worldWidth) * worldWidth;
    others.push({ x, y, far: dx * dx + (y - center.y) ** 2 });
  }
  others.sort((a, b) => a.far - b.far);
  // Every few of the nearer half, so that the places of a large realm are not all in its middle.
  const step = Math.max(1, Math.floor(others.length / 2 / SPOTS));
  return [center, ...others.filter((_, i) => i > 0 && i % step === 0).slice(0, SPOTS)];
}

/**
 * The room of a name: a rectangle around its middle, half as long and as
 * high as these, turned with the name, and the upright bounds of that
 */
type Box = {
  x: number;
  y: number;
  long: number;
  high: number;
  cos: number;
  sin: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
};

/** How far a box reaches from its middle along a direction */
const reach = (box: Box, cos: number, sin: number) =>
  box.long * Math.abs(box.cos * cos + box.sin * sin) +
  box.high * Math.abs(box.cos * sin - box.sin * cos);

/** True when two boxes overlap. A leaning name is no larger than its letters, as an upright bound would be. */
function touches(a: Box, b: Box): boolean {
  if (!(a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1)) return false;
  // The sides of either box are the directions that can keep the two apart.
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  for (const [cos, sin] of [
    [a.cos, a.sin],
    [-a.sin, a.cos],
    [b.cos, b.sin],
    [-b.sin, b.cos],
  ]) {
    if (Math.abs(dx * cos + dy * sin) >= reach(a, cos, sin) + reach(b, cos, sin)) return false;
  }
  return true;
}

function textBox(x: number, y: number, width: number, height: number, angle: number): Box {
  // About a letter between two names on one line, so that they do not read as one.
  const long = width / 2 + Math.max(NAME_GAP, height * 0.3);
  const high = height / 2 + NAME_GAP / 2;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const box = { x, y, long, high, cos, sin, x0: 0, y0: 0, x1: 0, y1: 0 };
  const [w, h] = [reach(box, 1, 0), reach(box, 0, 1)];
  return { ...box, x0: x - w, y0: y - h, x1: x + w, y1: y + h };
}

/** The box moved across the world, for a name across the edge of the map */
const shifted = (box: Box, by: number): Box => ({
  ...box,
  x: box.x + by,
  x0: box.x0 + by,
  x1: box.x1 + by,
});

/** Boxes on the map, by cell, so that a test reads only its neighbors */
class Grid {
  private static readonly CELL = 64;
  private readonly cells = new Map<number, Box[]>();

  add(box: Box): void {
    this.each(box, (key) => {
      const boxes = this.cells.get(key);
      if (boxes) boxes.push(box);
      else this.cells.set(key, [box]);
    });
  }

  touches(box: Box, counts: (other: Box) => boolean = () => true): boolean {
    let found = false;
    this.each(box, (key) => {
      found ||= this.cells.get(key)?.some((other) => counts(other) && touches(box, other)) ?? false;
    });
    return found;
  }

  private each(area: Box, visit: (key: number) => void): void {
    const cell = Grid.CELL;
    for (let row = Math.floor(area.y0 / cell); row <= Math.floor(area.y1 / cell); row++) {
      for (
        let column = Math.floor(area.x0 / cell);
        column <= Math.floor(area.x1 / cell);
        column++
      ) {
        visit(row * 4096 + column);
      }
    }
  }
}

/** Place the names at once, as for an image that does not move */
export function placeNamesNow(...args: Parameters<typeof placeNames>): PlacedName[] {
  const placing = placeNames(...args);
  for (;;) {
    const step = placing.next();
    if (step.done) return step.value;
  }
}

/** The map that the names go on */
export type NamedMap = {
  worldWidth: number;
  /** The color id of the location at a point */
  locationAt: (x: number, y: number) => number;
  /** Whether the location with a color id is sea or lake */
  isWater: (id: number) => boolean;
};

/**
 * Place the names, in their order, on the whole world at one scale. Each name
 * takes the largest size that fits on its own land, or none. The view has no
 * say, so a pan changes nothing.
 *
 * A world of names takes longer than a frame, so this stops before each name.
 *
 * @param scale CSS pixels for each world unit
 * @param last The names as they were placed last at this scale, by key
 */
export function* placeNames(
  names: readonly RealmName[],
  scale: number,
  { worldWidth, locationAt, isWater }: NamedMap,
  measure: MeasureText,
  last: ReadonlyMap<string, PlacedName> = new Map(),
): Generator<void, PlacedName[]> {
  const placed: PlacedName[] = [];
  const boxes = new Grid();
  // The places of the names that are still to come, which an earlier name
  // does not take, so that it does not push out a name whose land is the same.
  const held = new Grid();
  const holder = new Map<Box, number>();
  for (const [n, { key, text }] of names.entries()) {
    const was = last.get(key);
    if (!was) continue;
    const size = was.size * scale;
    const width = measure(text, was.capitals) * size;
    const box = textBox(was.x * scale, was.y * scale, width, size * 1.15, was.angle);
    for (const shift of [-worldWidth * scale, 0, worldWidth * scale]) {
      const copy = shifted(box, shift);
      held.add(copy);
      holder.set(copy, n);
    }
  }
  const owners = new Int32Array(0x10000).fill(-1);
  names.forEach(({ land }, n) => land.forEach((id) => (owners[id] = n)));

  /**
   * The share of a name's letters off its land, or 1 once it is more than
   * `most`, and the share over water between its ends on the land
   */
  const offLand = (
    n: number,
    x: number,
    y: number,
    width: number,
    size: number,
    angle: number,
    most: number,
  ): [number, number] => {
    const [cos, sin] = [Math.cos(angle) / scale, Math.sin(angle) / scale];
    const columns = Math.max(3, Math.ceil(width / size));
    let [misses, wet] = [0, 0];
    /** The ends of each line of letters that are on the land */
    const ends = [0, 0];
    for (let i = 0; i < columns; i++) {
      // From the two ends inward, because an end is the most likely to miss.
      const edge = (i >> 1) / (columns - 1);
      const along = ((i % 2 === 0 ? edge : 1 - edge) - 0.5) * width;
      const before = misses;
      for (const line of [0, 1]) {
        const across = (line - 0.5) * 0.7 * size;
        const at = locationAt(x + along * cos - across * sin, y + along * sin + across * cos);
        if (owners[at] === n) {
          if (i < 2) ends[line]++;
          continue;
        }
        // Water between two ends on the land is the realm's, as a strait or a bay.
        if (ends[line] === 2 && isWater(at)) {
          wet++;
          continue;
        }
        if (++misses > most * columns * 2) return [1, 0];
      }
      // A first or last letter wholly off the land reads as the neighbor's.
      if (i < 2 && misses - before === 2 && most <= OFF_LAND) return [1, 0];
    }
    return [misses / (columns * 2), wet / (columns * 2)];
  };

  for (const [n, realm] of names.entries()) {
    yield;
    const { shape, text, spots } = realm;
    if (realm.isPlace) {
      const { x, y } = shape.center;
      const width = measure(text, false) * PLACE_SIZE;
      boxes.add(textBox(x * scale, y * scale, width, PLACE_SIZE * PLACE_LINE, 0));
      placed.push({ realm, x, y, angle: 0, size: PLACE_SIZE / scale, capitals: false });
      continue;
    }
    const major = shape.major * scale;
    // A name reads left to right, so a slope folds into the upright half.
    const lean = shape.angle - Math.round(shape.angle / Math.PI) * Math.PI;
    const long = shape.major / shape.minor >= LONG_REALM;
    const angles = long ? [Math.max(-MAX_LEAN, Math.min(MAX_LEAN, lean)), 0] : [0];
    // The points of the land are the middles of its locations, so the land goes a little further.
    const room = (shape.major * 1.2 + worldWidth / 400) * scale;

    const smaller = (size: number) => (size > MIN_SIZE ? Math.max(MIN_SIZE, size * SIZE_STEP) : 0);
    const was = last.get(realm.key);
    // A name that showed stands back from the places of those to come only
    // while it can, so that it does not go.
    fit: for (const yields of was ? [true, false] : [true]) {
      for (
        let size = realm.isQuiet ? QUIET_SIZE : MAX_SIZE;
        size >= MIN_SIZE;
        size = smaller(size)
      ) {
        const capitals = size >= CAPITALS_FROM && major >= CAPITALS_REALM;
        // Title case stays below the size of capitals, so that a larger name is never the lesser one.
        if (!capitals) size = Math.min(size, CAPITALS_FROM - 1);
        const width = measure(text, capitals) * size;
        if (width > room) continue;
        // Set in `tryAt`, which the compiler does not follow
        let best = null as { x: number; y: number; angle: number; box: Box } | null;
        const leading = n < (was ? MAJORS_KEPT : MAJORS);
        const most = leading && size === MIN_SIZE ? MAJOR_OFF_LAND : OFF_LAND;
        let least = Infinity;
        /** Take the spot if it is better than the best so far */
        const tryAt = (x: number, y: number, angle: number): boolean => {
          const box = textBox(x * scale, y * scale, width, size * 1.15, angle);
          if (boxes.touches(box)) return false;
          if (yields && held.touches(box, (other) => holder.get(other)! > n)) return false;
          const [off, wet] = offLand(n, x, y, width, size, angle, Math.min(most, least));
          // Water lets a name fit, but a spot on the land is the better. Of
          // equal spots the first, because the best come first. Past its
          // share, water is as off the land.
          if (off > most || (wet > OVER_WATER && off + wet > most) || off + wet >= least)
            return false;
          [best, least] = [{ x, y, angle, box }, off + wet];
          return true;
        };
        // A name keeps its place while it still fits there, so that a step of
        // the timeline moves only the names that must.
        const keeps =
          was?.capitals === capitals &&
          Math.abs(was.size * scale - size) < 0.01 &&
          angles.some((angle) => Math.abs(angle - was.angle) < KEPT_LEAN) &&
          tryAt(was.x, was.y, was.angle);
        search: for (const angle of keeps ? [] : angles) {
          for (const { x, y } of spots) {
            if (tryAt(x, y, angle) && least === 0) break search;
          }
        }
        if (best === null) continue;

        const { box, ...place } = best;
        // The world wraps, so a name takes its place on both sides of the edge.
        for (const shift of [-worldWidth * scale, 0, worldWidth * scale]) {
          boxes.add(shifted(box, shift));
        }
        placed.push({ realm, ...place, size: size / scale, capitals });
        break fit;
      }
    }
  }
  return placed;
}
