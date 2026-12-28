export interface Point {
  x: number;
  y: number;
}

/** A mark that asks for its name */
export interface NameWish extends Point {
  row: number;
  name: string;
  /** The own row: semibold, and it stands even where it covers other marks. */
  strong?: boolean;
  /** One of the first rows of the table: its name may stand further off. */
  first?: boolean;
}

export interface PlacedName {
  row: number;
  name: string;
  x: number;
  y: number;
  strong: boolean;
  /** The hairline from the mark to a name that does not stand at it */
  lead?: Lead;
}

type Lead = [from: Point, to: Point];

/** Left, top, right, bottom */
export type Box = [number, number, number, number];

const HEIGHT = 14;
/** From a mark's center to a name at its side, and over or under it */
const BESIDE = 7;
/** How much nearer a name stands to its own mark than to any other */
const CLEAR = 3;
/** The own mark lies over the marks that this circle around it holds. */
const OWN = 8;
/** A hairline keeps so far from other marks, and a name at its end keeps further from them. */
const PASS = 3;
const FREE = 5;
/** Two hairlines nearer than this read as one, or as crossed. */
const APART = 5;
/** The lengths of a hairline; the long ones are for the first names */
const SHORT = [14, 20, 26, 36];
const LONG = [50, 65, 83];
/** What a place costs a name, in px of a hairline: to need one, and to cover a mark of the background */
const LEAD = 12;
const COVERED = 8;
/** What it costs that another name has to give way, each time more; the own name does so for few */
const AWAY = 100;
const OWN_AWAY = 300;
/** So many of the first names can push others away. The rest take a place that is free. */
const PUSHING = 30;
/** How often names that gave way are placed again. More place few more, and the page waits for them. */
const AGAIN = 100;
/** Between a name and the next one beside it, and between a name and a hairline */
const GAP = 4;
/** Each is far from the one before, so that the first of equal places lie all around. */
const DIRECTIONS = Array.from({ length: 32 }, (_, i): Point => {
  const angle = ((i * 5 - 4) * Math.PI) / 16;
  return { x: Math.cos(angle), y: Math.sin(angle) };
});

const overlaps = (a: Box, b: Box, gap = 0) =>
  a[0] < b[2] + gap && a[2] + gap > b[0] && a[1] < b[3] && a[3] > b[1];

/** Whether a line comes nearer to a box than `gap` */
function meets([a, b]: Lead, box: Box, gap: number) {
  let enter = 0;
  let leave = 1;
  for (const [from, by, low, high] of [
    [a.x, b.x - a.x, box[0] - gap, box[2] + gap],
    [a.y, b.y - a.y, box[1] - gap, box[3] + gap],
  ]) {
    if (by === 0) {
      if (from <= low || from >= high) return false;
      continue;
    }
    const [one, other] = [(low - from) / by, (high - from) / by];
    enter = Math.max(enter, Math.min(one, other));
    leave = Math.min(leave, Math.max(one, other));
  }
  return enter < leave;
}

/** From a point to the nearest edge of a box, 0 inside it */
const distance = (p: Point, box: Box) =>
  Math.hypot(Math.max(box[0] - p.x, 0, p.x - box[2]), Math.max(box[1] - p.y, 0, p.y - box[3]));

const side = (a: Point, b: Point, c: Point) =>
  (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
const cross = ([a, b]: Lead, [c, d]: Lead) =>
  side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;

/** From a point to a line between two others */
function fromLine(p: Point, [a, b]: Lead) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

const along = ([a, b]: Lead, t: number): Point => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});

interface Plot {
  wishes: readonly NameWish[];
  /** Every mark a name could be read with */
  marks: readonly Point[];
  /** Where names may stand */
  plot: Box;
  width: (text: string, strong: boolean) => number;
  /** What names keep off, such as the values of curves and the line of the zero */
  taken?: readonly Box[];
  /** What names and their hairlines keep off */
  solid?: readonly Box[];
  /** Names keep to the line of their mark, as in a strip. */
  level?: boolean;
  /** What a name covers only where it has no other place: the background, and the lines of curves */
  behind?: readonly Point[];
}

interface Place {
  box: Box;
  lead?: Lead;
  cost: number;
}

/** The letters are shorter than their line. */
const letters = (box: Box): Box => [box[0], box[1] + 2, box[2], box[3] - 2];

const boxOf = ([a, b]: Lead): Box => [
  Math.min(a.x, b.x) - APART,
  Math.min(a.y, b.y) - APART,
  Math.max(a.x, b.x),
  Math.max(a.y, b.y),
];

const isNear = (a: Lead, b: Lead) =>
  overlaps(boxOf(a), boxOf(b)) &&
  [0.35, 0.7, 1].some((t) => fromLine(along(a, t), b) < APART || fromLine(along(b, t), a) < APART);

const isCrossed = (a: Place, b: Place) =>
  overlaps(a.box, b.box, GAP) ||
  (a.lead !== undefined && meets(a.lead, letters(b.box), GAP)) ||
  (b.lead !== undefined && meets(b.lead, letters(a.box), GAP)) ||
  (a.lead !== undefined &&
    b.lead !== undefined &&
    (cross(a.lead, b.lead) || isNear(a.lead, b.lead)));

/**
 * Where the names of a plot stand. A name at its mark is level with it or
 * centered over or under it, and nearer to it than to any other mark. Elsewhere
 * a hairline leads to it, which crosses no other and passes no mark. A name
 * without such a place is left out: the own one last, and then the first of `wishes`.
 */
export function placeNames(plot: Plot): PlacedName[] {
  const places = new Map(plot.wishes.map((wish) => [wish, placesOf(wish, plot)]));
  let best = new Map<NameWish, Place>();
  let most = 0;
  const placed = new Map<NameWish, Place>();
  /** How often each gave way */
  const gave = new Map<NameWish, number>();
  const pushing = new Set(plot.wishes.slice(0, PUSHING));
  const waiting = plot.wishes.filter((wish) => places.get(wish)?.length);
  for (let turn = plot.wishes.length + AGAIN; turn > 0; turn--) {
    const wish = waiting.shift();
    if (!wish) break;
    let least = Infinity;
    let found: Place | undefined;
    let away: NameWish[] = [];
    for (const place of places.get(wish) ?? []) {
      if (place.cost >= least) continue;
      const inWay = [...placed].flatMap(([other, at]) => (isCrossed(place, at) ? other : []));
      if (inWay.length > 0 && !pushing.has(wish)) continue;
      const cost = inWay.reduce(
        (sum, other) => sum + (other.strong ? OWN_AWAY : AWAY) * (1 + (gave.get(other) ?? 0)),
        place.cost,
      );
      if (cost < least) [least, found, away] = [cost, place, inWay];
    }
    if (!found) continue;
    placed.set(wish, found);
    for (const other of away) {
      placed.delete(other);
      gave.set(other, (gave.get(other) ?? 0) + 1);
      if (pushing.has(other)) waiting.push(other);
    }
    const worth = [...placed.keys()].reduce(
      (sum, w) => sum + (w.strong ? 99 : 1 + 1 / (1 + plot.wishes.indexOf(w))),
      0,
    );
    if (worth > most) [best, most] = [new Map(placed), worth];
  }
  return Array.from(best, ([{ row, name, strong = false }, { box, lead }]) => ({
    row,
    name,
    x: box[0],
    y: box[1],
    strong,
    lead,
  }));
}

/** The places that the marks leave for a name, whatever the other names do */
function placesOf(
  wish: NameWish,
  { wishes, marks, plot, width, taken = [], solid = [], level = false, behind = [] }: Plot,
): Place[] {
  const wide = width(wish.name, !!wish.strong);
  const boxAt = (x: number, y: number): Box => [x, y, x + wide, y + HEIGHT];
  const full = [
    ...taken,
    ...solid,
    ...wishes.map((m): Box => [m.x - 4, m.y - 4, m.x + 4, m.y + 4]),
  ];
  const others = marks.filter((m) => m.x !== wish.x || m.y !== wish.y);
  const isInside = (box: Box) =>
    box[0] >= plot[0] && box[2] <= plot[2] && box[1] >= plot[1] - 2 && box[3] <= plot[3] + 2;
  const fits = (box: Box) => isInside(box) && !full.some((other) => overlaps(box, other));
  const covered = (box: Box) => {
    const [left, top, right, bottom] = letters(box);
    let count = 0;
    // For each of some 200 places this can go over the marks of the whole world.
    for (const { x, y } of behind)
      if (x > left - 2 && x < right + 2 && y > top - 2 && y < bottom + 2 && ++count === 3) break;
    return COVERED * count;
  };

  const beside = [
    boxAt(wish.x + BESIDE, wish.y - HEIGHT / 2),
    boxAt(wish.x - BESIDE - wide, wish.y - HEIGHT / 2),
    ...(level
      ? []
      : [boxAt(wish.x - wide / 2, wish.y - 6 - HEIGHT), boxAt(wish.x - wide / 2, wish.y + 6)]),
  ];
  const places = beside.flatMap((box, i): Place | [] => {
    const near = distance(wish, letters(box)) + 1.5 + CLEAR;
    const isOwn = others.every((m) => distance(m, letters(box)) >= near);
    return isOwn && fits(box) ? { box, cost: i + covered(box) } : [];
  });
  const lengths = [...SHORT, ...(wish.first || wish.strong ? LONG : [])];
  for (const length of level ? [] : lengths) {
    if (length > (plot[2] - plot[0]) / 4) break;
    for (const { x, y } of DIRECTIONS) {
      const end = { x: wish.x + x * length, y: wish.y + y * length };
      const isFlat = Math.abs(x) > 1.5 * Math.abs(y);
      const box = boxAt(
        x > 0.2 ? end.x + 1 : x < -0.2 ? end.x - 1 - wide : end.x - wide / 2,
        end.y - (isFlat ? HEIGHT / 2 : y < 0 ? HEIGHT - 3 : 3),
      );
      if (!fits(box) || others.some((m) => distance(m, letters(box)) < FREE)) continue;
      const lead: Lead = [wish.strong ? along([wish, end], OWN / length) : wish, end];
      // Between marks that touch it goes out at the side.
      const isPast = (m: Point) =>
        fromLine(m, lead) < Math.min(PASS, 0.5 * Math.hypot(m.x - wish.x, m.y - wish.y));
      // Its start lies on the edge of the own block.
      if (others.some(isPast) || solid.some((block) => meets(lead, block, -1))) continue;
      places.push({ box, lead, cost: LEAD + length + covered(box) });
    }
  }
  if (places.length > 0 || !wish.strong) return places;
  // It can still be read over a mark, but not under a line or the edge of a small plot.
  const struck = (b: Box) =>
    full.filter((other) => overlaps(b, other)).length +
    taken.filter((line) => overlaps(b, line)).length * full.length;
  const outside = beside.filter((b) => !overlaps(b, plot));
  const left = [beside.filter(isInside), outside].find((boxes) => boxes.length > 0) ?? beside;
  return [{ box: left.reduce((a, b) => (struck(b) < struck(a) ? b : a)), cost: 0 }];
}
