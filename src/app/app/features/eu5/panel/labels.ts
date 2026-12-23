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
  /** The marks that it names: several at one place share a line. */
  of: readonly { row: number; name: string }[];
  x: number;
  y: number;
  strong: boolean;
  /** The hairline from the mark to a name that does not stand at it */
  lead?: [from: Point, to: Point];
}

/** Left, top, right, bottom */
export type Box = [number, number, number, number];

const HEIGHT = 14;
/** From a mark's center to a name at its side, and over or under it */
const BESIDE = 7;
/** How much nearer a name stands to its own mark than to any other */
const CLEAR = 3;
/** The own mark lies over the marks that this circle around it holds. */
const OWN = 8;
/**
 * How often the names are placed, each time in another order. More tries place few more names,
 * and the page waits for them at each change of the map mode and of the panel's width.
 */
const TRIES = 4;
/** More names than this never all find room, and each try goes over all marks for each of them. */
const RETRIED = 30;
/** Marks nearer to each other than this, their width, touch and share one line of names. */
const HERE = 7;
/** So near, a mark whose name found no room alone shares the line of its neighbor. */
const NEAR = 14;
/** No other mark stands nearer than this to a name with a hairline. */
const FREE = 7;
/** The lengths of a hairline; the long ones are for the first names */
const SHORT = [17, 26, 36];
const LONG = [50, 65, 83];
/** On a plot up to this width, a hairline longer than the first of these reads as part of the data. */
const NARROW = 330;
/** Between a name and the next one beside it, and between a name and a hairline */
const GAP = 4;
const DIRECTIONS = [
  -45, 45, -135, 135, -90, 90, 0, 180, -22, 22, -158, 158, -67, 67, -113, 113, -11, 11, -169, 169,
  -33, 33, -147, 147, -56, 56, -124, 124, -79, 79, -101, 101,
].map((degrees): Point => {
  const angle = (degrees * Math.PI) / 180;
  return { x: Math.cos(angle), y: Math.sin(angle) };
});

const overlaps = (a: Box, b: Box, gap = 0) =>
  a[0] < b[2] + gap && a[2] + gap > b[0] && a[1] < b[3] && a[3] > b[1];

/** Whether a line comes nearer to a box than `gap` */
function meets([a, b]: [Point, Point], box: Box, gap: number) {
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
const cross = ([a, b]: [Point, Point], [c, d]: [Point, Point]) =>
  side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;

/** From a point to a line between two others */
function fromLine(p: Point, [a, b]: [Point, Point]) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

const along = ([a, b]: [Point, Point], t: number): Point => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});

interface Place {
  box: Box;
  lead?: [from: Point, to: Point];
}

interface Plot {
  wishes: readonly NameWish[];
  /** Every mark a name could be read with */
  marks: readonly Point[];
  /** Where names may stand */
  plot: Box;
  width: (text: string, strong: boolean) => number;
  /** What names keep off, such as the values of curves and the line of the zero */
  taken?: readonly Box[];
  /** Names keep to the line of their mark, as in a strip. */
  level?: boolean;
  /** What a name covers only where it has no other place: the background, and the lines of curves */
  behind?: readonly Point[];
}

/**
 * Where the names of a plot stand. A name at its mark is level with it or
 * centered over or under it, and nearer to it than to any other mark. Elsewhere
 * a hairline leads to it, which crosses no other and passes no mark. A name
 * without such a place is left out: the first of `wishes` count for most.
 */
export function placeNames(plot: Plot): PlacedName[] {
  const { wishes } = plot;
  let order = wishes;
  /** How often each found no place so far */
  const missed = new Map<NameWish, number>();
  let best: PlacedName[] = [];
  let most = -1;
  // A name can take the only place of the next one, which then goes before it.
  const tries = wishes.length > RETRIED ? 1 : TRIES;
  for (let i = 0; i < tries; i++) {
    const { placed, left } = placeInOrder({ ...plot, wishes: order }, missed);
    const worth = wishes.reduce((sum, wish, at) => sum + (left.has(wish) ? 0 : 1 / (at + 1)), 0);
    if (worth > most) [best, most] = [placed, worth];
    if (left.size === 0) break;
    for (const wish of left) missed.set(wish, (missed.get(wish) ?? 0) + 1);
    const rank = (wish: NameWish) => missed.get(wish) ?? 0;
    order = order.toSorted((a, b) => Number(!!b.strong) - Number(!!a.strong) || rank(b) - rank(a));
  }
  return best;
}

function placeInOrder(
  { wishes, marks, plot, width, taken = [], level = false, behind = [] }: Plot,
  /** Those that had no place in an order before this one */
  missed: ReadonlyMap<NameWish, number>,
): {
  placed: PlacedName[];
  left: ReadonlySet<NameWish>;
} {
  const full = [...taken, ...wishes.map((m): Box => [m.x - 4, m.y - 4, m.x + 4, m.y + 4])];
  const names: Box[] = [];
  const leads: [Point, Point][] = [];
  const placed: PlacedName[] = [];
  const done = new Set<NameWish>();
  const left = new Set<NameWish>();
  const reach = plot[2] - plot[0];

  /** Where the names of `of`, of this width, stand to the first mark, if there is a place */
  const placeOf = (
    wish: NameWish,
    of: readonly NameWish[],
    wide: number,
    isClear: boolean,
  ): Place | undefined => {
    const boxAt = (x: number, y: number): Box => [x, y, x + wide, y + HEIGHT];
    const others = marks.filter(
      (m) =>
        Math.hypot(m.x - wish.x, m.y - wish.y) >= HERE &&
        !of.some(({ x, y }) => x === m.x && y === m.y),
    );
    // The letters are shorter than their line.
    const letters = (box: Box): Box => [box[0], box[1] + 2, box[2], box[3] - 2];
    const isInside = (box: Box) =>
      box[0] >= plot[0] && box[2] <= plot[2] && box[1] >= plot[1] - 2 && box[3] <= plot[3] + 2;
    const fits = (box: Box) =>
      isInside(box) &&
      !full.some((other) => overlaps(box, other)) &&
      !names.some((name) => overlaps(box, name, GAP)) &&
      !leads.some((line) => meets(line, letters(box), GAP)) &&
      !(isClear && behind.some((point) => distance(point, letters(box)) < 2));
    const own = (box: Box) => {
      const near = distance(wish, letters(box)) + 1.5;
      return others.every((m) => distance(m, letters(box)) >= near + CLEAR);
    };

    const beside = [
      boxAt(wish.x + BESIDE, wish.y - HEIGHT / 2),
      boxAt(wish.x - BESIDE - wide, wish.y - HEIGHT / 2),
      ...(level
        ? []
        : [boxAt(wish.x - wide / 2, wish.y - 6 - HEIGHT), boxAt(wish.x - wide / 2, wish.y + 6)]),
    ];
    const box = beside.find((b) => fits(b) && own(b));
    if (box) return { box };
    for (const length of level ? [] : lengthsOf(wish))
      for (const { x, y } of DIRECTIONS) {
        const end = { x: wish.x + x * length, y: wish.y + y * length };
        const isFlat = Math.abs(x) > 1.5 * Math.abs(y);
        const candidate = boxAt(
          x > 0.2 ? end.x + 1 : x < -0.2 ? end.x - 1 - wide : end.x - wide / 2,
          end.y - (isFlat ? HEIGHT / 2 : y < 0 ? HEIGHT - 3 : 3),
        );
        const line: [Point, Point] = [wish.strong ? along([wish, end], OWN / length) : wish, end];
        if (!fits(candidate)) continue;
        if (others.some((m) => distance(m, letters(candidate)) < FREE)) continue;
        if (leads.some((l) => cross(l, line))) continue;
        if (others.some((m) => fromLine(m, line) < 4)) continue;
        if (names.some((name) => meets(line, letters(name), GAP))) continue;
        return { box: candidate, lead: [{ x: wish.x, y: wish.y }, end] };
      }
    if (!wish.strong || isClear) return undefined;
    // It can still be read over a mark, but not under a line or the edge of a small plot.
    const struck = (b: Box) =>
      full.filter((other) => overlaps(b, other)).length +
      taken.filter((line) => overlaps(b, line)).length * full.length;
    const outside = beside.filter((b) => !overlaps(b, plot));
    const left = [beside.filter(isInside), outside].find((boxes) => boxes.length > 0) ?? beside;
    return { box: left.reduce((a, b) => (struck(b) < struck(a) ? b : a)) };
  };
  const lengthsOf = ({ first, strong }: NameWish) =>
    [...SHORT, ...(!first && !strong ? [] : reach > NARROW ? LONG : LONG.slice(0, 1))].filter(
      (length) => length <= reach / 4,
    );

  for (const wish of wishes) {
    if (done.has(wish)) continue;
    // Marks at one place share one line of names, or else the first has it.
    const same = wish.strong
      ? [wish]
      : wishes.filter(
          (w) =>
            !done.has(w) &&
            !w.strong &&
            Math.hypot(w.x - wish.x, w.y - wish.y) <
              (missed.has(wish) || missed.has(w) ? NEAR : HERE),
        );
    const place = (of: readonly NameWish[]) => {
      const wide = width(of.map((w) => w.name).join(", "), !!wish.strong);
      const at =
        (behind.length > 0 && placeOf(wish, of, wide, true)) || placeOf(wish, of, wide, false);
      if (!at) return false;
      const { box, lead } = at;
      names.push(box);
      if (lead) leads.push(lead);
      placed.push({ of, x: box[0], y: box[1], strong: !!wish.strong, lead });
      for (const w of of) done.add(w);
      return true;
    };
    if (place(same) || (same.length > 1 && place([wish]))) continue;
    done.add(wish);
    left.add(wish);
  }
  return { placed, left };
}
