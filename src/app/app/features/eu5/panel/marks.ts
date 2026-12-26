import type { Scale } from "./scale";

/** A row on a plot, in fractions of it, from its lower left corner */
export interface Mark {
  row: number;
  name: string;
  x: number;
  y: number;
  /** Off its line in a strip, in px down */
  shift?: number;
  /** A block from here to there across, and from the reference line to `y`, in place of a dot */
  block?: { from: number; to: number; color: string };
}

export interface Size {
  width: number;
  height: number;
}

/** Where a mark is drawn on a plot of this size, in px from its upper left corner */
export const pxOf = (
  { x, y, shift = 0 }: Pick<Mark, "x" | "y" | "shift">,
  { width, height }: Size,
) => ({ x: x * width, y: (1 - y) * height + shift });

/** A drag on a plot, in fractions of it */
export interface Area {
  x: [number, number];
  y: [number, number];
}

export const areaOf = (a: { x: number; y: number }, b: { x: number; y: number }): Area => ({
  x: [Math.min(a.x, b.x), Math.max(a.x, b.x)],
  y: [Math.min(a.y, b.y), Math.max(a.y, b.y)],
});

/**
 * The nearest mark to a place on a plot of this size, not further than `reach` px. A block has
 * all that is over and under it, since a low one is a line.
 */
export function markAt<M extends Mark>(
  marks: readonly M[],
  at: { x: number; y: number },
  size: Size,
  reach: number,
): M | null {
  const pointer = pxOf(at, size);
  let nearest: M | null = null;
  let least = reach;
  for (const mark of marks) {
    const { x, y } = pxOf(mark, size);
    const distance = mark.block
      ? Math.max(mark.block.from - at.x, at.x - mark.block.to, 0) * size.width
      : Math.hypot(x - pointer.x, y - pointer.y);
    if (distance <= least) {
      least = distance;
      nearest = mark;
    }
  }
  return nearest;
}

const ARROWS: Record<string, [x: number, y: number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/**
 * The mark that a key goes to from `from`: the nearest one the arrow's way, where
 * a step aside counts double, or the first and the last from left to right. Blocks stand in a
 * row, so there it is the next one.
 * Null for another key, and `from` where there is none that way.
 */
export function markByKey<M extends Mark>(
  marks: readonly M[],
  from: M,
  key: string,
  size: Size,
): M | null {
  if (key === "Home") return marks.reduce((a, b) => (b.x < a.x ? b : a), from);
  if (key === "End") return marks.reduce((a, b) => (b.x > a.x ? b : a), from);
  const way = ARROWS[key];
  if (!way) return null;
  const start = pxOf(from, size);
  let next = from;
  let least = Infinity;
  for (const mark of marks) {
    const { x, y } = pxOf(mark, size);
    const [dx, dy] = [x - start.x, y - start.y];
    const along = dx * way[0] + dy * way[1];
    const aside = mark.block ? 0 : 2 * (Math.abs(dx * way[1]) + Math.abs(dy * way[0]));
    const cost = along + aside;
    if (along > (mark.block ? 0 : 0.5) && cost < least) {
      least = cost;
      next = mark;
    }
  }
  return next;
}

/** Steps up and down that keep marks of one place apart on the line of a strip, in px */
const STACK = [0, -5, 5, -2.5, 2.5, -7.5, 7.5];

/** How far each mark steps off its line. It never leaves its value. */
export function stack(marks: readonly { x: number; line: number }[], width: number): number[] {
  const seen = new Map<string, number>();
  return marks.map(({ x, line }) => {
    const place = `${line}:${Math.round((x * width) / 6)}`;
    const before = seen.get(place) ?? 0;
    seen.set(place, before + 1);
    return STACK[before % STACK.length];
  });
}

/** The place of a day between the first and the last one, from 0 to 1 */
export const dayPlace = (at: readonly number[], day: number) =>
  (day - at[0]) / (at[at.length - 1] - at[0] || 1);

/** A line in fractions of the plot. A missing value breaks it, and is no zero. */
export function linePoints(
  at: readonly number[],
  values: readonly (number | null)[],
  scale: Scale,
): [x: number, y: number | null][] {
  return at.map((day, i) => {
    const value = values[i];
    const x = dayPlace(at, day);
    if (value == null || (scale.log && value <= 0)) return [x, null];
    return [x, Math.min(1, Math.max(0, scale.at(value)))];
  });
}

/** What happened on a day where a line jumps: "+38 locations" */
export interface Note {
  at: number;
  text: string;
}

/** Notes from the largest number down, three at most, and none over another */
export function placeNotes(
  notes: readonly (Note & { x: number })[],
  width: number,
  measure: (text: string) => number,
) {
  const size = (text: string) => Number(text.match(/\d[\d,.]*/)?.[0].replaceAll(",", "") ?? 0);
  const placed: (Note & { x: number; left: number })[] = [];
  for (const note of notes.toSorted((a, b) => size(b.text) - size(a.text))) {
    if (placed.length === 3) break;
    const wide = measure(note.text) + 8;
    const at = note.x * width;
    const left = at + wide > width ? at - wide : at;
    if (
      left >= 0 &&
      placed.every((p) => left > p.left + measure(p.text) + 8 || left + wide < p.left)
    )
      placed.push({ ...note, left });
  }
  return placed;
}
