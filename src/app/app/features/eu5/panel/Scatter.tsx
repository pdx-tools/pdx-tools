import { useMemo } from "react";
import { formatInt } from "@/lib/format";
import { figure, tick } from "./forms";
import { MarkPlot } from "./MarkPlot";
import type { Arm, Count, PlotMark } from "./MarkPlot";
import type { Area } from "./marks";
import {
  axisFigure,
  axisFloor,
  axisTick,
  axisTitle,
  axisWord,
  boundsOf,
  curvePath,
  groupFloor,
  inLine,
  limitsOf,
  limitWords,
  pickCurves,
  scaleOf,
  within,
} from "./scale";
import type { Axis, Curves, Scale } from "./scale";
import { SUBJECTS } from "./set";
import type { Narrowed, SubjectKind } from "./set";

export type { Axis, Curves } from "./scale";

/** One mark with none behind it has nothing to compare with. */
const FEWEST = 2;

/** Finding a place for each of hundreds of names stops the page, and a plot has room for about 30. */
const ASKED = 40;

/** The rows, the functions, the axes and `label` keep their identity, since the plot is made anew with each. */
interface ScatterProps<R extends { row: number }> {
  rows: readonly R[];
  /** What the rows are; they narrow with the set of their kind. */
  subject: SubjectKind;
  name: (row: R) => string;
  /** The size goes across, */
  x: Axis<R>;
  /** and what is had for each piece of it goes up. */
  y: Axis<R>;
  open?: (row: number) => void;
  own?: number | null;
  /** Dotted lines of an equal third figure, at values that the chart picks */
  curves?: Curves<R>;
  /** Where the lit row can go from its place, each with its words. Without a light it is that of `rest`. */
  arms?: {
    of: (row: number) => { x: number; y: number; text: string; strong: boolean }[];
    rest: number | null;
  };
  /** A dashed line across at a value of `y`, such as the average of the world */
  reference?: { value: number; label: string };
  /** What kinds of mark there are; a press on one leaves its marks. A kind without a mark is plain. */
  keys?: readonly { label: string; has: (row: R) => boolean; mark?: "ring" }[];
  /**
   * Rows that stand back, small and pale. They light and open as the others do, but get no name
   * and no key: that of the others says what they are not.
   */
  pale?: (row: R) => boolean;
  /**
   * All rows of the world, for `rows` that the reader chose among them. The others are pale,
   * counted apart, and taken by no drag. The axes and the curves are the world's, and reach
   * further only for a row of `rows` that is past their end.
   */
  world?: readonly R[];
  /** The rows to name, in this order */
  label?: readonly number[];
  /** What rows without a figure are: "not recorded" */
  missing?: string;
  /** The rows that count, where a figure that is no axis leaves out the others: "500K people" */
  only?: Limit<R>;
}

interface Limit<R> {
  text: string;
  has: (row: R) => boolean;
}

const inScale = (scale: Scale, value: number) => {
  const at = scale.at(value);
  return at > -1e-6 && at < 1 + 1e-6;
};

/** The figures of a row by an axis that can place it, or null */
export function figureOn<R>(axis: Axis<R>, row: R): number | null {
  const value = axis.value(row);
  if (value === null || (axis.log && value <= 0)) return null;
  return axis.min !== undefined && value < axis.min ? null : value;
}

/** How many of the rows a chart draws. The line names a limit only if no axis shows it. */
export function countWords<R extends { row: number }>(
  rows: readonly R[],
  axes: readonly Axis<R>[],
  marks: number,
  noun: string,
  {
    missing = "not recorded",
    only,
    all = rows.length,
  }: Pick<ScatterProps<R>, "missing" | "only"> & { all?: number } = {},
): Count {
  const limits = [
    ...(only ? [only] : []),
    ...axes.flatMap((axis): Limit<R>[] => {
      const { min } = axis;
      if (min === undefined) return [];
      const text = `${tick(min, axis.form)} ${axis.unit ?? axisWord(axis)}`;
      return [{ text, has: (row) => (axis.value(row) ?? min) >= min }];
    }),
  ];
  let left = rows;
  const words = limits.map(({ text, has }, i) => {
    const before = left.length;
    left = left.filter(has);
    if (i === 0) return `, from ${text}`;
    const under = before - left.length;
    return under > 0 ? `, ${formatInt(under)} under ${text}` : "";
  });
  const gaps = left.filter((row) => axes.some((axis) => axis.value(row) === null)).length;
  const isPart = marks < all;
  const whole = `${isPart ? `${formatInt(marks)} of ` : ""}${formatInt(all)} ${noun}`;
  return {
    line: isPart ? `${whole}${only ? `, from ${only.text}` : ""}` : "",
    full: `${whole}${words.join("")}${gaps > 0 ? `, ${formatInt(gaps)} ${missing}` : ""}`,
  };
}

/** The axis of a group of countries, whose own rows set the floor of a log one */
function floored<R>(axis: Axis<R>, rows: readonly R[]): Axis<R> {
  if (!axis.log || axis.min !== undefined) return axis;
  return { ...axis, min: groupFloor(rows.flatMap((row) => figureOn(axis, row) ?? [])) };
}

/** The axis of the world, from a lower value on where one of `rows` has less */
function lowered<R>(axis: Axis<R>, rows: readonly R[]): Axis<R> {
  if (axis.min === undefined) return axis;
  const values = rows.map((row) => axis.value(row) || Infinity);
  return { ...axis, min: axisFloor(axis.min, Math.min(...values)) };
}

/** From the back to the front: background, then plain marks, then the named ones, then the own one */
export function layered(marks: readonly PlotMark[], wishes: readonly PlotMark[]): PlotMark[] {
  const named = new Set(wishes);
  const layer = (mark: PlotMark) =>
    mark.own ? 3 : named.has(mark) ? 2 : mark.look === "pale" ? 0 : 1;
  return marks.toSorted((a, b) => layer(a) - layer(b));
}

/** Two measures that vary freely, and one mark for each row */
export function Scatter<R extends { row: number }>({
  rows,
  subject,
  name,
  x: across,
  y: up,
  open,
  own = null,
  curves,
  arms,
  reference,
  keys,
  pale,
  world,
  label,
  missing,
  only,
}: ScatterProps<R>) {
  const noun = SUBJECTS[subject];

  // The far places of a country are its pattern; its axes know where to start.
  const { x, y, axes } = useMemo(() => {
    const axes = [across, up].map((axis) =>
      subject === "country" ? floored(axis, world ?? rows) : axis,
    );
    const [x, y] = world ? axes.map((axis) => lowered(axis, rows)) : axes;
    return { x, y, axes };
  }, [subject, across, up, rows, world]);

  const plot = useMemo(() => {
    const chosen = world && new Set(rows.map(({ row }) => row));
    const isBehind = ({ row }: R) => chosen !== undefined && !chosen.has(row);
    // A filter can have a part of a country, which then stands for it.
    const all = world ? [...world.filter(isBehind), ...rows] : rows;
    const drawn = all.flatMap((row) => {
      if (only && !only.has(row) && (!world || isBehind(row))) return [];
      const across = figureOn(x, row);
      const up = figureOn(y, row);
      return across === null || up === null ? [] : { row, across, up };
    });
    if (world ? drawn.every(({ row }) => isBehind(row)) : drawn.length < FEWEST) return null;
    // Those that only a lower start of an axis lets in do not stretch the other one: the
    // rate of a village can be ten times that of any country.
    const spanned = drawn.filter(
      ({ row }) => !isBehind(row) || axes.every((axis) => figureOn(axis, row) !== null),
    );
    const xs = scaleOf(
      spanned.map((d) => d.across),
      x,
    );
    const heights = spanned.map((d) => d.up);
    // A background has no need of its own far values.
    const [low, high] = y.bounded ? boundsOf(heights, world ? 0.3 : 1) : [-Infinity, Infinity];
    const ys = scaleOf(
      // Those that the reader looks for have their place on the axis.
      spanned.flatMap(({ row, up }) =>
        (up >= low && up <= high) || row.row === own || chosen?.has(row.row) ? up : [],
      ),
      y,
    );
    const marks = drawn
      .filter((d) => inScale(xs, d.across) && (y.bounded || inScale(ys, d.up)))
      .map(({ row, across, up }) => {
        const height = ys.at(up);
        const look =
          isBehind(row) || pale?.(row)
            ? ("pale" as const)
            : (keys?.find((key) => key.mark && key.has(row))?.mark ?? ("plain" as const));
        const third = curves?.value(row);
        const mark: PlotMark = {
          row: row.row,
          name: name(row),
          x: xs.at(across),
          y: Math.min(1, Math.max(0, height)),
          past: height > 1.001 ? "up" : height < -0.001 ? "down" : undefined,
          look,
          own: row.row === own,
          figures: [
            `${axisFigure(x, across)} ${axisWord(x)}`,
            `${axisFigure(y, up)} ${axisWord(y)}`,
            third != null && curves && `${figure(third, curves.form)} ${inLine(curves.label)}`,
          ]
            .filter(Boolean)
            .join(" \u00b7 "),
        };
        return { row, across, up, mark };
      });
    const byRow = new Map(marks.map(({ mark }) => [mark.row, mark]));
    const asked = (label ?? []).flatMap((row) => byRow.get(row) ?? []).slice(0, ASKED);
    const counted = marks.filter(({ row }) => !isBehind(row));
    const whole = `of ${formatInt(counted.length)} ${noun}`;
    // Rows that the reader chose are drawn whatever `only` says.
    const count = countWords(rows, [x, y], counted.length, noun, {
      missing,
      only: world ? undefined : only,
    });
    const others = world && [marks.length - counted.length, world.length - rows.length];
    const behind = others?.map(formatInt).join(" of ").concat(` other ${noun}`);
    const line = [count.line, behind].filter(Boolean).join(" \u00b7 ");
    return {
      xs,
      ys,
      counted,
      count: behind ? { line, full: `${count.full}, before ${behind}` } : count,
      whole,
      layers: layered(
        marks.map(({ mark }) => mark),
        asked,
      ),
      wishes: [
        ...asked.slice(0, 3),
        ...alone(
          marks.map(({ mark }) => mark),
          ys,
        ),
        ...asked.slice(3),
      ],
      curves: curves
        ? (curves.only
            ? [curvePath(curves.only.value, curves.y, xs, ys)]
            : pickCurves(
                marks.flatMap(({ row }) => curves.value(row) ?? []),
                curves.y,
                xs,
                ys,
              )
          ).map(({ value, points }) => ({ text: tick(value, curves.form), points }))
        : [],
      keys: (keys ?? []).flatMap(({ label, has, mark }) => {
        const kept = new Set(marks.flatMap(({ row }) => (has(row) ? row.row : [])));
        return kept.size === 0 ? [] : { label, mark, rows: kept, text: `${whole} \u00b7 ${label}` };
      }),
      xTicks: xs.ticks.map((value) => ({ at: xs.at(value), text: axisTick(x, value) })),
      yTicks: ys.ticks.map((value) => ({ at: ys.at(value), text: axisTick(y, value) })),
      // The axis, and the zero where it is not the axis
      rules: [0, ...(ys.ticks[0] < 0 ? [ys.at(0)] : [])],
    };
  }, [rows, name, x, y, axes, own, curves, keys, pale, world, label, missing, only, noun]);

  const armsOf = useMemo(
    () =>
      arms &&
      plot &&
      ((row: number): Arm[] =>
        arms
          .of(row)
          .map(({ x, y, ...words }) => ({ x: plot.xs.at(x), y: plot.ys.at(y), ...words }))),
    [arms, plot],
  );

  if (!plot) return null;
  const { xs, ys, counted, whole } = plot;

  const pick = (area: Area): Narrowed => {
    const across = limitsOf(xs, ...area.x);
    const up = limitsOf(ys, ...area.y);
    const words = [limitWords(x, across), limitWords(y, up)].filter(Boolean).join(", ");
    return {
      rows: new Set(
        counted.flatMap((d) => (within(d.across, across) && within(d.up, up) ? d.mark.row : [])),
      ),
      text: words ? `${whole} \u00b7 ${words}` : whole,
      area: { x: sides(xs, across), y: sides(ys, up) },
    };
  };

  const zero = ys.ticks[0] < 0 && ys.at(0);
  return (
    <MarkPlot
      subject={subject}
      title={`${y.label} and ${inLine(x.label)}`}
      yTitle={axisTitle(y, ys.ticks.length)}
      xTitle={axisTitle(x, xs.ticks.length)}
      logs={[y, x].flatMap(({ log, label }) => (log ? label : []))}
      marks={plot.layers}
      wishes={plot.wishes}
      rules={plot.rules}
      xTicks={plot.xTicks}
      yTicks={plot.yTicks}
      curves={plot.curves}
      curvesLabel={curves?.only?.label ?? curves?.label}
      arms={armsOf}
      rest={arms?.rest}
      reference={
        reference && {
          at: ys.at(reference.value),
          label: reference.label,
          text: axisFigure(y, reference.value),
        }
      }
      keys={plot.keys}
      count={plot.count}
      hasWorld={world !== undefined}
      pick={pick}
      open={open}
    >
      {zero !== false && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 border-t border-edge"
          style={{ top: `${(1 - zero) * 100}%` }}
        />
      )}
    </MarkPlot>
  );
}

/** Limits as the sides of the box over the plot */
export function sides(scale: Scale, [from, to]: [number | null, number | null]): [number, number] {
  return [
    from === null ? 0 : Math.max(0, scale.at(from)),
    to === null ? 1 : Math.min(1, scale.at(to)),
  ];
}

/** The highest mark where it stands alone, and the lowest where the axis passes zero */
function alone(marks: readonly PlotMark[], scale: Scale): PlotMark[] {
  const sorted = marks.filter((mark) => mark.look !== "pale").sort((a, b) => b.y - a.y);
  if (sorted.length < 3) return [];
  const [top, second] = sorted;
  const [next, low] = sorted.slice(-2);
  return [
    ...(top.y - second.y > 0.03 ? [top] : []),
    ...(scale.ticks[0] < 0 && next.y - low.y > 0.03 ? [low] : []),
  ];
}
