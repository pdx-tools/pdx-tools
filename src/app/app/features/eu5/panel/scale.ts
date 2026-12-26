import { change, figure, tick } from "./forms";
import type { Form } from "./forms";

/** An axis: its measure, its unit and the values it takes. */
export interface Axis<R> {
  /** The measure, such as "Income last month" */
  label: string;
  /** After the label on the axis, and after a figure or a limit: "ducats" */
  unit?: string;
  /** What the unit counts for each of: "1M people". A limit leaves it out. */
  per?: string;
  /** The measure's short name, in the words of a narrowed set and after a figure */
  short?: string;
  /** What follows a figure, where that is not the name: "people" of a population */
  noun?: string;
  form: Form;
  /** Null when the save does not record it */
  value: (row: R) => number | null;
  log?: true;
  /** Rows under this value are left out, and the axis starts at it. */
  min?: number;
  /** A share that no row has the whole of: the axis ends by its rows, and not at 100%. */
  partial?: true;
  /** A change: its figures have a sign. */
  signed?: true;
  /** A few values far from all others stand at the end of the axis, and do not stretch it. */
  bounded?: true;
}

/** A round value on an axis, or as a limit: "+50%" on that of a change */
export const axisTick = ({ form, signed }: Pick<Axis<never>, "form" | "signed">, value: number) =>
  `${signed && value > 0 ? "+" : ""}${tick(value, form)}`;
export const axisFigure = ({ form, signed }: Pick<Axis<never>, "form" | "signed">, value: number) =>
  signed ? change(value, form) : figure(value, form);

/**
 * A measure's place on a plot, from 0 to 1. The charts draw in these fractions,
 * so that marks, names, the drag box and the axis share one geometry.
 */
export interface Scale {
  log: boolean;
  ticks: number[];
  at: (value: number) => number;
  from: (fraction: number) => number;
  /** The fractions of the first and the last value; a scale with room has marks past no end */
  ends: [number, number];
}

/** The room at an end of a scale whose marks stand on it, so that they are whole */
const ROOM = 0.045;
const LOG_ENDS = [1, 1.5, 2, 3, 5, 7, 10];

const decade = (value: number) => 10 ** Math.floor(Math.log10(value));
/** Float dust off a product of round numbers */
const tidy = (value: number) => Number(value.toPrecision(12));

/** A round part of `span`, which it has at most `count` of */
export function step(span: number, count: number) {
  const raw = span / count;
  const unit = decade(raw);
  return tidy(([1, 2, 2.5, 5, 10].find((m) => m * unit >= raw * 0.999) ?? 10) * unit);
}

/** The first value of an axis: `from`, or a round one that leaves an own figure off the line of the axis */
export function axisFloor(from: number, own: number | null | undefined): number {
  const low = (own || Infinity) * 0.8;
  return low >= from ? from : Math.floor(low / decade(low)) * decade(low);
}

/** Up to one in so many values at an end of a bounded axis can be far from the others. */
const FAR = 25;

/**
 * The values between which a bounded axis runs. A value is far when it is further from
 * the zero and all but the outermost values than `reach` times these are from each other.
 */
export function boundsOf(values: readonly number[], reach = 1): [low: number, high: number] {
  const sorted = values.toSorted((a, b) => a - b);
  const out = Math.floor(sorted.length / FAR);
  const low = Math.min(0, sorted[out] ?? 0);
  const high = Math.max(0, sorted.at(-1 - out) ?? 0);
  const room = (high - low) * reach;
  return [low - room, high + room];
}

/**
 * The first value of a log axis for a group whose smallest rows lie far under
 * the others: one player who is nearly gone would push all the rest together.
 * Undefined where none is that small, or so many that they are part of the pattern.
 */
export function groupFloor(values: readonly number[]): number | undefined {
  if (values.length === 0) return undefined;
  const far = median(values) / 20;
  const kept = values.filter((value) => value >= far);
  const out = values.length - kept.length;
  if (out === 0 || out > values.length / 10) return undefined;
  return logStart(Math.min(...kept));
}

/** The highest round value at which a log axis can start to show `value` */
const logStart = (value: number) =>
  tidy((LOG_ENDS.findLast((m) => m * decade(value) <= value * 1.0001) ?? 1) * decade(value));

function logTicks(min: number, max: number) {
  // Over two and a half decades, 2 and 5 crowd the axis.
  const marks = Math.log10(max / min) > 2.4 ? [1] : [1, 2, 5];
  const ticks: number[] = [];
  for (let unit = decade(min); unit <= max; unit *= 10)
    for (const m of marks) {
      const value = tidy(m * unit);
      if (value >= min * 0.999 && value <= max * 1.001) ticks.push(value);
    }
  return ticks;
}

/**
 * The scale of `values`, which hold no null, and nothing at or under zero if it
 * is `log`. Shares run from 0 to 100% in quarters, unless they are `partial`; a change is
 * no share. With `room`, an end that marks stand on lies a little inside the plot.
 */
export function scaleOf(
  values: readonly number[],
  {
    form,
    log = false,
    min,
    partial = false,
    signed = false,
    room = false,
  }: {
    form: Form;
    log?: boolean;
    min?: number;
    partial?: boolean;
    signed?: boolean;
    room?: boolean;
  },
): Scale {
  let lo = Infinity;
  let hi = -Infinity;
  for (const value of values) {
    if (value < lo) lo = value;
    if (value > hi) hi = value;
  }
  if (log) {
    const last = LOG_ENDS.find((m) => m * decade(hi) >= hi * 0.9999) ?? 10;
    const start = min ?? logStart(lo);
    const end = Math.max(tidy(last * decade(hi)), start * 2);
    const span = Math.log(end / start);
    return {
      log,
      ticks: logTicks(start, end),
      at: (value) => Math.log(value / start) / span,
      from: (fraction) => start * Math.exp(fraction * span),
      ends: [0, 1],
    };
  }
  const share = form === "percent" && !partial && !signed && lo >= 0 && hi <= 1;
  const low = min ?? Math.min(0, lo);
  const every = share ? 0.25 : step(hi - low || 1, 4);
  const start = min ?? Math.floor(low / every + 1e-9) * every;
  const end = share ? 1 : Math.max(Math.ceil(hi / every - 1e-9) * every, start + every);
  const ticks: number[] = [];
  for (let i = Math.ceil(start / every - 1e-9); i * every <= end + every * 1e-6; i++)
    ticks.push(tidy(i * every));
  const inside = room || (share && values.some((v) => v === 0 || v === 1)) ? ROOM : 0;
  const width = (end - start) / (1 - 2 * inside);
  return {
    log,
    ticks,
    at: (value) => inside + (value - start) / width,
    from: (fraction) => Math.min(end, Math.max(start, start + (fraction - inside) * width)),
    ends: [inside, 1 - inside],
  };
}

/** A side of a drag this near to the end of the plot is on it, and is no limit. */
const EDGE = 0.02;

/** The values between which a drag along one axis holds, null for a side without a limit. */
export type Limits = [from: number | null, to: number | null];

/**
 * The limits of a drag from `a` to `b`, in fractions. They go outward to two
 * digits and the marks are taken by them, so that words and rows agree.
 */
export function limitsOf(scale: Scale, a: number, b: number): Limits {
  const round = (value: number, side: "floor" | "ceil") => {
    if (value === 0) return 0;
    const unit = decade(Math.abs(value)) / 10;
    return tidy(Math[side](tidy(value / unit)) * unit);
  };
  return [
    a <= Math.max(EDGE, scale.ends[0]) ? null : round(scale.from(a), "floor"),
    b >= Math.min(1 - EDGE, scale.ends[1]) ? null : round(scale.from(b), "ceil"),
  ];
}

export function within(value: number, [from, to]: Limits): boolean {
  return (from === null || value >= from) && (to === null || value <= to);
}

/** "Development from 2,200", "Control 20% to 50%", or null without a limit. */
export function limitWords<R>(axis: Axis<R>, [from, to]: Limits): string | null {
  const name = axis.short ?? axis.label;
  if (from !== null && to !== null)
    return `${name} ${axisTick(axis, from)}\u00a0to\u00a0${axisTick(axis, to)}`;
  if (from !== null) return `${name} from ${axisTick(axis, from)}`;
  return to === null ? null : `${name} to ${axisTick(axis, to)}`;
}

const unitOf = ({ unit = "", per }: Pick<Axis<never>, "unit" | "per">) =>
  per ? `${unit} per ${per}` : unit;

/** Fewer values on an axis do not show that they grow by a factor. */
const SHOWS_LOG = 3;

/** An axis's title: "Income last month, ducats". A log scale is named where its ticks do not show it. */
export function axisTitle(
  axis: Pick<Axis<never>, "label" | "unit" | "per" | "log">,
  ticks: number,
): string {
  return [axis.label, axis.unit && unitOf(axis), axis.log && ticks < SHOWS_LOG && "log scale"]
    .filter(Boolean)
    .join(", ");
}

/** What follows a figure of this axis outside of it: "ducats", "development" */
export function axisWord<R>(axis: Axis<R>): string {
  if (axis.unit) return unitOf(axis);
  if (axis.noun) return axis.noun;
  // A share has its sign already.
  return inLine((axis.short ?? axis.label).replace(/^% /, ""));
}

/** A name as it reads after a figure: "uncontrolled dev.", but "RGO levels" */
export const inLine = (name: string) => name.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());

/** A family of lines, each of one value of a third figure that x and y make up. */
export interface Curves<R> {
  /** What is equal along a line: "Uncontrolled dev." */
  label: string;
  form: Form;
  /** The third figure of a row */
  value: (row: R) => number | null;
  /** y on the line of `value`, at `x` */
  y: (value: number, x: number) => number;
  /** The one line to draw, such as that of the world's average, in place of round values */
  only?: { value: number; label: string };
}

export interface CurvePath {
  value: number;
  /** Fractions of the plot, from left to right */
  points: [number, number][];
}

const SAMPLES = 200;

export function curvePath(value: number, y: Curves<never>["y"], x: Scale, scale: Scale): CurvePath {
  const points: [number, number][] = [];
  for (let i = 0; i <= SAMPLES; i++) {
    const fx = i / SAMPLES;
    const at = y(value, x.from(fx));
    if (scale.log && at <= 0) continue;
    const fy = scale.at(at);
    if (fy >= scale.ends[0] && fy <= scale.ends[1]) points.push([fx, fy]);
  }
  return { value, points };
}

/**
 * Up to three round values with marks on both sides, from the highest down,
 * whose labels at the right end of their lines stay apart.
 */
export function pickCurves(
  values: readonly number[],
  y: Curves<never>["y"],
  x: Scale,
  scale: Scale,
): CurvePath[] {
  const sorted = values.filter((v) => v > 0).sort((a, b) => b - a);
  // One stray mark does not deserve a line of its own.
  const top = sorted[sorted.length < 60 ? 0 : 2];
  const bottom = sorted.at(-1);
  if (top === undefined || bottom === undefined) return [];
  const picked: CurvePath[] = [];
  for (let unit = decade(top), i = 0; i < 4; unit /= 10, i++)
    for (const m of [5, 3, 2, 1]) {
      const value = tidy(m * unit);
      const before = picked.at(-1);
      if (picked.length === 3 || value >= top || value < bottom) continue;
      if (before && value * 2.4 > before.value) continue;
      const path = curvePath(value, y, x, scale);
      const end = path.points.at(-1);
      if (!end || end[1] < 0.04) continue;
      const apart = picked.every(({ points }) => {
        const other = points[points.length - 1];
        return Math.abs(other[1] - end[1]) > 0.075 || Math.abs(other[0] - end[0]) > 0.12;
      });
      if (apart) picked.push(path);
    }
  return picked;
}

export function median(values: readonly number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  return (sorted[(sorted.length - 1) >> 1] + sorted[sorted.length >> 1]) / 2;
}

/** Past this rank a line runs along the edge. */
const LAST_DRAWN = 20;

/** The scale of all lines, which has rank 1 on top */
export function seriesScale(
  lines: readonly { values: readonly (number | null)[] }[],
  { form, log, reference }: { form: Form; log?: true; reference?: number },
): Scale {
  const rank = form === "rank";
  const values = lines
    .flatMap((line) => line.values)
    .concat(reference ?? null)
    .filter((v) => v !== null)
    .filter((v) => !log || v > 0)
    .map((v) => (rank ? Math.min(LAST_DRAWN, v) : v));
  if (!rank) return scaleOf(values, { form, log });
  const last = Math.max(2, ...values);
  return {
    log: false,
    ticks: last > 10 ? [1, 10, last] : [1, last],
    at: (value) => (last - value) / (last - 1),
    from: (fraction) => last - fraction * (last - 1),
    ends: [0, 1],
  };
}

/** How many values each of the bars has. Bars are equally wide on the scale, also a log one. */
export function countBars(values: readonly number[], scale: Scale, bars: number): number[] {
  const counts = Array.from({ length: bars }, () => 0);
  for (const value of values)
    counts[Math.min(bars - 1, Math.max(0, Math.floor(scale.at(value) * bars)))]++;
  return counts;
}

const ROUND = [1, 1.5, 2, 3, 4, 5, 6, 8, 10];

/** The value of the full tone: a round one that 19 of 20 cells stay under */
export function fullTone(values: readonly number[]): { full: number; over: boolean } {
  const sorted = values.filter((v) => v > 0).sort((a, b) => a - b);
  if (sorted.length === 0) return { full: 1, over: false };
  const most = sorted[sorted.length - 1];
  const wanted = sorted[Math.floor(sorted.length * 0.95)] ?? most;
  const unit = 10 ** Math.floor(Math.log10(wanted));
  const full = Number(
    ((ROUND.find((m) => m * unit >= wanted * 0.999) ?? 10) * unit).toPrecision(3),
  );
  return { full, over: most > full * 1.0001 };
}
