import { useMemo, useRef, useState } from "react";
import type React from "react";
import type { ReactNode } from "react";
import { cx } from "class-variance-authority";
import { useColorScheme } from "@/components/atlas/colorScheme";
import type { ColorScheme } from "@/components/atlas/colorScheme";
import { focusRing } from "@/components/game/focusRing";
import { edgeFor } from "@/components/viz/edgeFor";
import { dayNumber, formatPlateDate, MONTH_ABBR, startOfYear } from "@/lib/gameDate";
import type { DateComponents } from "@/lib/gameDate";
import { figure, NOT_RECORDED, tick } from "./forms";
import type { Form } from "./forms";
import { ReadLine, useNameWidth, usePlace } from "./MarkPlot";
import { setActions, useLitRow, useNarrowed } from "./set";
import type { SubjectKind } from "./set";

/**
 * For goods, as many tones as there are names at most, each apart from every other one, also
 * for the color blind. The game has several goods in one olive.
 */
const TONES: Record<ColorScheme, readonly string[]> = {
  light: ["#1da12b", "#86111b", "#6d6a00", "#aa75f8", "#df6b93", "#75007f", "#745a83", "#1c49be"],
  dark: ["#3567de", "#cd7671", "#639bb4", "#23d2a2", "#85700b", "#b1389b", "#d496f9", "#e1ab23"],
};

/** `--paper-2`, which the chart is on */
const PAPER: Record<ColorScheme, string> = { light: "#fbfbfa", dark: "#171b20" };

/** Lines across on a log scale, in times of its middle, those that matter most first */
const ROUND = [1, 0.5, 2, 0.2, 5, 0.75, 1.5, 3, 0.3, 10, 0.1, 20];

/* In px */
const AXIS = 38;
const TOP = 8;
const BOTTOM = 22;
const EMBLEM = 16;
/** From an end of a line to its emblem */
const LEAD = 8;
/** Beside the plot, where those without a line have their ticks */
const STUB = 9;
const LINE = 15;
/** The height is for at least and at most so many names. */
const NAMES = { wide: [19, 22], small: [14, 14] } as const;
/** A longer name is cut. The line under the chart has it in full. */
const NAME = 110;
/** Between a name and its figure */
const FIGURE_GAP = 14;
const REACH = { mouse: 16, touch: 28 };

/** Its value at each date, null for a gap. It can start later than the chart, and ends with it. */
export interface Line {
  row: number;
  name: string;
  /** Its color in the game */
  colorHex: string;
  emblem: ReactNode;
  values: readonly (number | null)[];
  /** Has no page to open */
  isPlain?: boolean;
}

/** How exactly a date is written for the reader */
type Reads = "year" | "month" | "day";
/** The number of dates that one press of an arrow key moves over */
const STRIDE: Record<Reads, number> = { year: 1, month: 12, day: 1 };
const dateName = (date: DateComponents, reads: Reads) =>
  reads === "day"
    ? formatPlateDate(date)
    : reads === "month"
      ? `${MONTH_ABBR[date.month]} ${date.year}`
      : `${date.year}`;

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** To each line the free tone that is nearest to its color in the game */
function tonesOf(named: readonly Line[], scheme: ColorScheme) {
  const free = [...TONES[scheme]];
  return new Map(
    // In the order of the table, not of the rank: a line then has the same tone on most pages.
    named
      .toSorted((a, b) => a.row - b.row)
      .map(({ row, colorHex }) => {
        const color = rgb(colorHex);
        const away = free.map((tone) => Math.hypot(...rgb(tone).map((c, i) => c - color[i])));
        return [row, free.splice(away.indexOf(Math.min(...away)), 1)[0]];
      }),
  );
}

interface Stroke {
  color: string;
  /** Around a color that the paper would swallow */
  edge: string | null;
}

/** A country or a side has its color on the map, which is beside the chart, also where two are alike. */
function strokesOf(
  named: readonly Line[],
  kind: SubjectKind,
  scheme: ColorScheme,
  own: number | null,
) {
  if (kind === "good")
    return new Map(
      Array.from(tonesOf(named, scheme), ([row, color]): [number, Stroke] => [
        row,
        { color, edge: null },
      ]),
    );
  return new Map(
    named.map(({ row, colorHex }): [number, Stroke] => [
      row,
      {
        color: colorHex,
        edge: row === own ? "var(--ink)" : edgeFor(colorHex, scheme === "dark", PAPER[scheme]),
      },
    ]),
  );
}

/** The tops of names beside line ends, which are one under the other in the order of the ends */
function placeEnds<E extends { y: number }>(ends: readonly E[], bottom: number) {
  // Names that overlap form a block, whose middle is that of its ends.
  const blocks: { of: E[]; top: number }[] = [];
  for (const end of ends.toSorted((a, b) => a.y - b.y)) {
    let of = [end];
    for (;;) {
      const tall = of.length * LINE;
      const middle = of.reduce((sum, { y }) => sum + y, 0) / of.length;
      const top = Math.min(bottom + LINE / 2 - tall, Math.max(0, middle - tall / 2));
      const before = blocks.at(-1);
      if (!before || before.top + before.of.length * LINE <= top) {
        blocks.push({ of, top });
        break;
      }
      blocks.pop();
      of = [...before.of, ...of];
    }
  }
  return blocks.flatMap(({ of, top }) => of.map((end, i) => ({ ...end, top: top + i * LINE })));
}

/** Between the lines across: a round step that a span needs six of at most */
function stepOf(span: number) {
  const power = 10 ** Math.floor(Math.log10(span));
  return (
    [0.1, 0.2, 0.5, 1].map((part) => part * power).find((step) => span / step <= 5) ?? 2 * power
  );
}

/** `zero` starts at 0, `fit` at the least value, and on a `log` one half is as far as double. */
type PlotScale = "zero" | "fit" | "log";

/** From the least to the largest value, with some room where it does not start at 0 */
function plotScale(low: number, high: number, height: number, scale: PlotScale) {
  const place = (value: number) => (scale === "log" ? Math.log(value) : value);
  const room = scale === "fit" ? (high - low) * 0.06 : 0;
  const [from, to] =
    scale === "log" ? [place(low / 1.04), place(high * 1.04)] : [low - room, high + room];
  return (value: number) => TOP + (height * (to - place(value))) / (to - from);
}

/** Round values on a log scale, those that matter most first */
function logValues(low: number, high: number, around: number | undefined) {
  if (around !== undefined) return ROUND.map((times) => times * around);
  const powers: number[] = [];
  for (let unit = 10 ** Math.floor(Math.log10(low)); unit <= high; unit *= 10) powers.push(unit);
  return [1, 5, 2].flatMap((times) => powers.map((unit) => times * unit));
}

interface Point {
  x: number;
  y: number;
}

/** From a place to the nearest point of the line between two others */
function awayFrom(a: Point, b: Point, px: number, py: number): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const along = ((px - a.x) * dx + (py - a.y) * dy) / (dx * dx + dy * dy || 1);
  const part = Math.min(1, Math.max(0, along));
  return Math.hypot(a.x + part * dx - px, a.y + part * dy - py);
}

/** A line as moves of a pen, which leaves the paper at a gap. A value between two gaps is a dot. */
function pathOf(points: readonly (Point | null)[]) {
  return points
    .map((point, i) => {
      if (!point) return "";
      const to = `${point.x.toFixed(1)},${point.y.toFixed(1)}`;
      if (points[i - 1]) return `L${to}`;
      return points[i + 1] ? `M${to}` : `M${to}h0`;
    })
    .join("");
}

const lastOf = ({ values }: Line) => values[values.length - 1] ?? -Infinity;

/** Over both halves of a wide panel */
export const wide = "@min-[920px]/inset:col-span-2";

/**
 * How a few of many went over the years, in one plot. Some have a color, and the
 * others are gray. An arrow goes from one to the next, or along the dates.
 */
export function LineChart({
  at,
  reads = "year",
  lines: courses,
  colored,
  own = null,
  kind,
  form = "percent",
  measure: label,
  about,
  isSmall = false,
  others: otherNames,
  othersLeave = false,
  around,
  scale = around === undefined ? "zero" : "log",
  guest,
  hasFigures = false,
  mark,
  read,
  onOpen,
}: {
  /** From the first to the last, not always equally far apart */
  at: readonly DateComponents[];
  reads?: Reads;
  lines: readonly Line[];
  /**
   * The rows with a color, eight goods at most. All of them have a name. The largest of the
   * others are too, as far as the height goes, where they have lines.
   */
  colored: readonly number[];
  /** The row whose line stands out */
  own?: number | null;
  kind: SubjectKind;
  form?: Form;
  measure: string;
  /** A line above a small chart */
  about?: string;
  /** Stands in a half of the page and is lower, in a `Section` that has the measure as its title */
  isSmall?: boolean;
  /** What those without a color are called */
  others?: string;
  /** Another line can rise out of the plot before the last date, so that it does not press those in color down. */
  othersLeave?: boolean;
  /**
   * The value that all are measured by. The scale is then a log one, on which half is as
   * far as double, and the others are only ticks at their last value: near it they are a tangle.
   */
  around?: number;
  scale?: PlotScale;
  /** One more line, which shows while it is lit elsewhere in the panel and leaves the scale as it is */
  guest?: Line;
  /** Each name has its figure, at the last date until the reader picks another. */
  hasFigures?: boolean;
  /** The date that the rest of the page shows, where that is not the last */
  mark?: DateComponents;
  /** What the line under the chart says of a row at a date, which is the last one until the reader picks another */
  read?: (row: number, date: number) => ReactNode;
  onOpen: (row: number) => void;
}) {
  const field = useRef<HTMLDivElement>(null);
  const place = usePlace(field);
  const measure = useNameWidth();
  const scheme = useColorScheme();
  const litRow = useLitRow(kind);
  const [byTouch, setByTouch] = useState(false);
  /** The date that the reader is at, or null where only the line is lit */
  const [step, setStep] = useState<number | null>(null);
  const last = at.length - 1;
  const isTicks = around !== undefined;
  const lit = [...courses, ...(guest ? [guest] : [])].find(({ row }) => row === litRow);

  const strokes = useMemo(
    () =>
      strokesOf(
        courses.filter(({ row }) => colored.includes(row)),
        kind,
        scheme,
        own,
      ),
    [courses, colored, kind, scheme, own],
  );
  const narrowed = useNarrowed(kind);
  const drawn = useMemo(() => {
    if (!place) return null;
    const names = Math.min(NAME, Math.max(...courses.map(({ name }) => measure(name, true))));
    const figures = hasFigures
      ? FIGURE_GAP +
        Math.max(
          ...courses.flatMap(({ values }) =>
            values.map((value) => (value === null ? 0 : measure(figure(value, form), true))),
          ),
        )
      : 0;
    const right = place.width - names - figures - EMBLEM - LEAD - STUB - 6;
    const height = place.height - TOP - BOTTOM;
    let [low, high] = scale === "zero" ? [0, 0] : [around ?? Infinity, around ?? -Infinity];
    for (const { row, values } of courses)
      for (const value of othersLeave && !colored.includes(row) ? values.slice(-1) : values)
        // A log scale has no place for a 0.
        if (value !== null && (scale !== "log" || value > 0))
          [low, high] = [Math.min(low, value), Math.max(high, value)];
    // Those that set the scale can all be at zero, or have no value.
    if (!(high > low))
      [low, high] = high > 0 ? [high / 2, high * 2] : scale === "log" ? [0.5, 2] : [0, 1];
    const y = plotScale(low, high, height, scale);
    const yTicks: number[] = [];
    const step = stepOf(high - low);
    const even: number[] = [];
    for (let i = Math.ceil(low / step); i * step <= high; i++) even.push(i * step);
    if (scale !== "log") yTicks.push(...even);
    else {
      const round = logValues(low, high, around).filter((value) => value >= low && value <= high);
      // A narrow range can lie between two round values.
      for (const value of round.length > 1 || around !== undefined ? round : even)
        if (yTicks.every((t) => Math.abs(y(t) - y(value)) > 24)) yTicks.push(value);
    }
    const axis = Math.max(AXIS, ...yTicks.map((value) => measure(tick(value, form), false) + 6));
    // Amounts all start close to zero, where their emblems would say nothing.
    const hasStarts = form === "percent" && courses.some(({ emblem }) => emblem);
    const left = axis + (hasStarts ? EMBLEM + LEAD : 0);
    const [start, end] = [dayNumber(at[0]), dayNumber(at[last])];
    const xOf = (day: number) => left + ((right - left) * (day - start)) / (end - start);
    const x = (i: number) => xOf(dayNumber(at[i]));
    const draw = (course: Line) => {
      const first = last + 1 - course.values.length;
      const points = course.values.map((value, i) =>
        value === null || (scale === "log" && value <= 0) ? null : { x: x(first + i), y: y(value) },
      );
      return { ...course, first, points, path: pathOf(points) };
    };
    const lines = courses.map(draw);
    const front = colored.flatMap((row) => lines.filter((line) => line.row === row));
    const others = lines.filter(({ row }) => !colored.includes(row));
    const room = Math.max(0, Math.floor(height / LINE) - front.length);
    const alsoNamed =
      around === undefined ? others.toSorted((a, b) => lastOf(b) - lastOf(a)).slice(0, room) : [];
    const ends = (of: typeof front, at: number) =>
      placeEnds(
        of.map(({ row, name, emblem, points }) => ({
          row,
          name,
          emblem,
          y: points.at(at)?.y ?? 0,
        })),
        TOP + height,
      );
    const yearly = xOf(startOfYear(1)) - xOf(0);
    const every = [1, 2, 4, 10, 20, 50].find((step) => step * yearly >= 44) ?? 100;
    const years: { year: number; x: number }[] = [];
    for (let year = at[0].year; year <= at[last].year; year++) {
      const x = xOf(startOfYear(year));
      if (year % every === 0 && x >= left && x < right - 12) years.push({ year, x });
    }
    return {
      axis,
      left,
      right,
      xOf,
      draw,
      bottom: TOP + height,
      x,
      y,
      lines,
      front,
      others,
      // One that starts later was not there at the first date.
      starts: ends(hasStarts ? front.filter(({ first }) => first === 0) : [], 0),
      // One that ended before the last date has no place there.
      ends: ends(
        [...front, ...alsoNamed].filter(({ points }) => points.at(-1)),
        -1,
      ),
      yTicks,
      years,
    };
  }, [place, measure, courses, colored, form, othersLeave, at, last, around, scale, hasFigures]);

  const light = (row: number | null) => setActions.light(row === null ? null : { kind, row });

  /** The line and the date at the pointer */
  const find = (event: React.MouseEvent, reach: number) => {
    if (!drawn) return { row: null, date: null };
    const { left: atLeft, top: atTop } = event.currentTarget.getBoundingClientRect();
    const [px, py] = [event.clientX - atLeft, event.clientY - atTop];
    const { left, right, front, lines, x } = drawn;
    const isIn = px >= left - 2 && px <= right + 2;
    const date = at.reduce(
      (near, _, i) => (Math.abs(x(i) - px) < Math.abs(x(near) - px) ? i : near),
      0,
    );
    const name = (event.target as Element).closest<HTMLElement>("[data-line]")?.dataset.line;
    if (name !== undefined) return { row: Number(name), date: null };
    let row: number | null = null;
    let least = reach;
    // One without a line is found at its tick, beside the plot.
    for (const { row: near, points } of px > right || !isTicks ? lines : front) {
      const end = points[points.length - 1];
      const away =
        px > right
          ? Math.abs((end?.y ?? Infinity) - py)
          : Math.min(
              ...points.map((point, i) =>
                point ? awayFrom(points[i - 1] ?? point, point, px, py) : Infinity,
              ),
            );
      if (away < least) [row, least] = [near, away];
    }
    return { row, date: isIn ? date : null };
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (lit && !lit.isPlain) onOpen(lit.row);
      return;
    }
    // The figure that is read goes before anything else that Esc takes back.
    if (event.key === "Escape" && (lit || step !== null)) {
      event.preventDefault();
      light(null);
      setStep(null);
      return;
    }
    const by = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    const along = STRIDE[reads];
    const steps = { ArrowLeft: -along, ArrowRight: along, Home: -last, End: last }[event.key];
    if (by === undefined && steps === undefined) return;
    event.preventDefault();
    setByTouch(false);
    const order = courses.toSorted((a, b) => lastOf(b) - lastOf(a));
    // A guest is not one of them.
    const here = order.find((line) => line === lit) ?? order[0];
    if (steps !== undefined) setStep(Math.min(last, Math.max(0, (step ?? last) + steps)));
    // Without a light, an arrow shows where it starts.
    const next = order[order.indexOf(here) + (lit && by ? by : 0)] ?? here;
    light(next.row);
  };

  const litLine = useMemo(() => lit && drawn?.draw(lit), [lit, drawn]);
  /** The name of a lit one that has none, which takes the place of those that it meets */
  const litEnd = litLine?.points[litLine.points.length - 1];
  const litTop =
    // A guest can end outside the plot.
    drawn &&
    litEnd &&
    litEnd.y >= 0 &&
    litEnd.y <= drawn.bottom &&
    drawn.ends.every(({ row }) => row !== litLine?.row)
      ? litEnd.y - LINE / 2
      : null;
  const date = lit ? Math.max(Math.min(step ?? 0, last), last + 1 - lit.values.length) : last;
  const then = lit?.values[date - last - 1 + lit.values.length];
  const litPoint = litLine?.points[date - litLine.first];
  const isPressed = lit && !lit.isPlain;
  const figureOf = (row: number) => {
    const values = [...courses, ...(lit ? [lit] : [])].find((line) => line.row === row)?.values;
    const value = values?.[(step ?? last) - last - 1 + values.length];
    return value == null ? NOT_RECORDED : figure(value, form);
  };
  const on = reads === "day" ? "on" : "in";
  const readOut = () => {
    if (!lit) return "";
    if (read) return read(lit.row, step === null ? last : date);
    const now = lit.values.at(-1);
    return [
      now != null &&
        `${figure(now, form)} ${reads === "month" ? "now" : `${on} ${dateName(at[last], reads)}`}`,
      date !== last && then != null && `${figure(then, form)} ${on} ${dateName(at[date], reads)}`,
    ]
      .filter(Boolean)
      .join(", ");
  };
  const title = `${label} since ${at[0].year}`;
  const hasOthers = courses.some(({ row }) => !colored.includes(row));
  const [least, most] = NAMES[isSmall ? "small" : "wide"];
  const faded = lit ? "opacity-25" : undefined;

  return (
    <section
      data-chart="leads"
      className={cx("min-w-0 text-[12px] leading-4 text-ink-2", !isSmall && wide)}
      onBlur={(event) => {
        // The words and the name around the chart belong to it.
        if (event.currentTarget.contains(event.relatedTarget)) return;
        light(null);
        setStep(null);
      }}
    >
      {!isSmall && <h2 className="sr-only">{title}</h2>}
      {(!isSmall || about || hasOthers) && (
        <div className={cx("mb-1 flex items-center justify-between gap-3", !isSmall && "min-h-5")}>
          <span>{isSmall ? about : label}</span>
          {hasOthers && (
            <span className="flex items-center gap-[5px] whitespace-nowrap">
              <span aria-hidden className="w-2 border-t-[1.5px] border-mark" />
              {otherNames}
            </span>
          )}
        </div>
      )}
      <div
        ref={field}
        // The arrows are the chart's own, so a screen reader hands them over.
        role="application"
        data-keys
        aria-roledescription="chart"
        aria-label={`${title}. Up and down go from one to the next, left and right through the ${reads === "day" ? "dates" : "years"}, Enter opens.`}
        tabIndex={0}
        className={cx("relative select-none", isPressed && "cursor-pointer", focusRing)}
        style={{
          height: isTicks
            ? 270
            : TOP + BOTTOM + LINE * Math.min(most, Math.max(least, courses.length)),
        }}
        onPointerMove={(event) => {
          if (event.pointerType === "touch") return;
          setByTouch(false);
          const { row, date } = find(event, REACH.mouse);
          light(row);
          setStep(date);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "touch") return;
          light(null);
          setStep(null);
        }}
        onClick={(event) => {
          const isTouch = (event.nativeEvent as PointerEvent).pointerType === "touch";
          const { row, date } = find(event, isTouch ? REACH.touch : REACH.mouse);
          setByTouch(isTouch);
          if (!isTouch && row !== null && !courses.find((line) => line.row === row)?.isPlain)
            onOpen(row);
          else {
            light(row);
            setStep(date);
          }
        }}
        onKeyDown={onKeyDown}
      >
        {drawn && place && (
          <div aria-hidden>
            {/* It cuts off a line that leaves the plot. */}
            <svg width={place.width} height={place.height} fill="none" className="absolute">
              {drawn.yTicks.map((value) => (
                <line
                  key={value}
                  x1={drawn.left}
                  x2={drawn.right}
                  y1={drawn.y(value)}
                  y2={drawn.y(value)}
                  strokeDasharray={value === around ? "4 3" : undefined}
                  className={value === around ? "stroke-ink" : "stroke-hair"}
                />
              ))}
              <path
                d={`M${drawn.left},${drawn.bottom}H${drawn.right}${drawn.years.map(({ x }) => `M${x},${drawn.bottom}v4`).join("")}`}
                className="stroke-edge"
              />
              <g className={faded}>
                {isTicks ? (
                  <path
                    d={drawn.others
                      .map(
                        ({ points }) =>
                          `M${drawn.right + 1},${points[points.length - 1]?.y ?? 0}h${STUB - 1}`,
                      )
                      .join("")}
                    strokeWidth={1.5}
                    className="stroke-mark"
                  />
                ) : (
                  drawn.others.map(({ row, path }) => (
                    <path
                      key={row}
                      d={path}
                      strokeLinejoin="round"
                      className="stroke-mark opacity-60"
                    />
                  ))
                )}
                {/* Paper around a line parts it from those that it crosses. */}
                {drawn.front.toReversed().map(({ row, path }) => (
                  <Course
                    key={row}
                    path={path}
                    width={row === own ? 3 : 2}
                    around={row === own ? 6 : 5}
                    stroke={strokes.get(row)}
                  />
                ))}
                <path
                  d={[
                    ...drawn.starts.map(
                      ({ y, top }) =>
                        `M${drawn.left - 1},${y}L${drawn.left - LEAD},${top + LINE / 2}`,
                    ),
                    ...drawn.ends.map(
                      ({ y, top }) =>
                        `M${drawn.right + 1},${y}h${STUB}L${drawn.right + STUB + LEAD},${top + LINE / 2}`,
                    ),
                  ].join("")}
                  className="stroke-edge"
                />
              </g>
              {mark && (
                <path
                  d={`M${drawn.xOf(dayNumber(mark))},4V${drawn.bottom}`}
                  strokeWidth={1.5}
                  className="stroke-ink"
                />
              )}
              {step !== null && (litLine || hasFigures) && (
                <path
                  d={`M${drawn.x(litLine ? date : step)},${TOP}V${drawn.bottom}`}
                  className="stroke-edge"
                />
              )}
              {litLine && (
                <g strokeLinejoin="round">
                  <Course
                    path={litLine.path}
                    width={litLine.row === own ? 3 : 2.5}
                    around={6}
                    stroke={strokes.get(litLine.row)}
                  />
                  {step !== null && litPoint && (
                    <circle
                      cx={litPoint.x}
                      cy={litPoint.y}
                      r={4}
                      strokeWidth={1.5}
                      fill={strokes.get(litLine.row)?.color ?? "var(--ink)"}
                      stroke={strokes.get(litLine.row)?.edge ?? "var(--paper-2)"}
                    />
                  )}
                </g>
              )}
            </svg>
            <span className="font-game-num leading-[14px] tabular-nums">
              {drawn.yTicks.map((value) => (
                <span
                  key={value}
                  className="absolute -translate-y-1/2 text-right"
                  style={{ width: drawn.axis - 6, top: drawn.y(value) }}
                >
                  {tick(value, form)}
                </span>
              ))}
              {drawn.years.map(({ year, x }) => (
                <span
                  key={year}
                  className="absolute -translate-x-1/2"
                  style={{ left: x, top: drawn.bottom + 6 }}
                >
                  {year}
                </span>
              ))}
              {drawn.starts.map(({ row, emblem, top }) => (
                <End
                  key={row}
                  row={row}
                  emblem={emblem}
                  place={{ left: drawn.axis, top }}
                  className={lit?.row === row ? undefined : faded}
                />
              ))}
              {drawn.ends
                .filter(({ top }) => litTop === null || Math.abs(top - litTop) >= LINE)
                .map(({ row, name, emblem, top }) => (
                  <End
                    key={row}
                    row={row}
                    emblem={emblem}
                    place={{ left: drawn.right + STUB + LEAD, top }}
                    className={cx(
                      lit?.row === row || (!lit && row === own) ? "font-semibold" : faded,
                      colored.includes(row) || lit?.row === row ? "text-ink" : "text-ink-2",
                    )}
                    figure={hasFigures ? figureOf(row) : undefined}
                  >
                    {name}
                  </End>
                ))}
              {litLine && litTop !== null && (
                <End
                  row={litLine.row}
                  emblem={litLine.emblem}
                  place={{ left: drawn.right + STUB + LEAD, top: litTop }}
                  className="font-semibold text-ink"
                  figure={hasFigures ? figureOf(litLine.row) : undefined}
                >
                  {litLine.name}
                </End>
              )}
            </span>
          </div>
        )}
      </div>
      <div className="mt-0.5 flex">
        <ReadLine
          lit={lit && { name: lit.name, figures: readOut() }}
          shown={narrowed}
          count={hasFigures && step !== null ? dateName(at[step], reads) : ""}
          hint=""
          onClear={narrowed ? () => setActions.clear() : undefined}
          onOpen={byTouch && isPressed ? () => onOpen(lit.row) : undefined}
        />
      </div>
    </section>
  );
}

/** A line in its color, or in ink without one */
function Course({
  path,
  width,
  around,
  stroke = { color: "var(--ink)", edge: null },
}: {
  path: string;
  width: number;
  /** The width of the paper that parts it from the lines it crosses */
  around: number;
  stroke?: Stroke;
}) {
  return (
    <g strokeLinejoin="round" strokeLinecap="round">
      <path d={path} strokeWidth={around} className="stroke-paper-2" />
      {stroke.edge && <path d={path} strokeWidth={width + 1} stroke={stroke.edge} />}
      {/* Narrower in an edge, which then shows without a heavier line */}
      <path d={path} strokeWidth={stroke.edge ? width - 0.5 : width} stroke={stroke.color} />
    </g>
  );
}

function End({
  emblem,
  row,
  place,
  className,
  figure,
  children,
}: {
  emblem: ReactNode;
  row: number;
  place: { left: number; top: number };
  className?: string;
  /** At the right edge */
  figure?: string;
  /** Its name, at the right end */
  children?: string;
}) {
  return (
    <span
      data-line={row}
      className={cx("absolute flex h-[15px] items-center gap-1 whitespace-nowrap", className)}
      style={figure === undefined ? place : { ...place, right: 0 }}
    >
      {emblem}
      {children && (
        <span className="truncate" style={{ maxWidth: NAME }}>
          {children}
        </span>
      )}
      {figure !== undefined && <b className="ml-auto pl-2 font-semibold">{figure}</b>}
    </span>
  );
}
