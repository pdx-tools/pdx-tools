import { useMemo } from "react";
import { formatInt } from "@/lib/format";
import { figure, tick } from "./forms";
import { MarkPlot } from "./MarkPlot";
import type { Count, PlotMark } from "./MarkPlot";
import type { Area } from "./marks";
import {
  axisFigure,
  axisTick,
  axisTitle,
  axisWord,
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

/** Under this many marks there is no pattern, and the table says it all. */
const FEWEST = 8;

/** The rows, the functions, the axes and `label` keep their identity, since the plot is made anew with each. */
export interface ScatterProps<R extends { row: number }> {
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
  /** A value of `y` that the reader compares with, such as an average */
  reference?: { value: number; label: string };
  /** What kinds of mark there are; a press on one leaves its marks. A kind without a mark is plain. */
  keys?: readonly { label: string; has: (row: R) => boolean; mark?: "ring" }[];
  /** The background of the others. It has no key: that of the others says what they are not. */
  pale?: (row: R) => boolean;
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
  reference,
  keys,
  pale,
  label,
  missing,
  only,
}: ScatterProps<R>) {
  const noun = SUBJECTS[subject];

  // The far places of a country are its pattern; its axes know where to start.
  const [x, y] = useMemo(
    () => (subject === "country" ? [floored(across, rows), floored(up, rows)] : [across, up]),
    [subject, across, up, rows],
  );

  const plot = useMemo(() => {
    const drawn = rows.flatMap((row) => {
      if (only && !only.has(row)) return [];
      const across = figureOn(x, row);
      const up = figureOn(y, row);
      return across === null || up === null ? [] : { row, across, up };
    });
    if (drawn.length < FEWEST) return null;
    const xs = scaleOf(
      drawn.map((d) => d.across),
      x,
    );
    const ys = scaleOf(
      drawn.map((d) => d.up),
      y,
    );
    const marks = drawn
      .filter((d) => inScale(xs, d.across) && inScale(ys, d.up))
      .map(({ row, across, up }) => {
        const look = pale?.(row)
          ? ("pale" as const)
          : (keys?.find((key) => key.mark && key.has(row))?.mark ?? ("plain" as const));
        const third = curves?.value(row);
        const mark: PlotMark = {
          row: row.row,
          name: name(row),
          x: xs.at(across),
          y: ys.at(up),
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
    const asked = (label ?? []).flatMap((row) => byRow.get(row) ?? []);
    const paths = curves
      ? pickCurves(
          marks.flatMap(({ row }) => curves.value(row) ?? []),
          curves.y,
          xs,
          ys,
        )
      : [];
    const whole = `of ${formatInt(marks.length)} ${noun}`;
    return {
      xs,
      ys,
      marks,
      count: countWords(rows, [x, y], marks.length, noun, { missing, only }),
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
      curves: paths.map(({ value, points }) => ({
        text: tick(value, curves?.form ?? "amount"),
        points,
      })),
      keys: (keys ?? []).flatMap(({ label, has, mark }) => {
        const kept = new Set(marks.flatMap(({ row }) => (has(row) ? row.row : [])));
        return kept.size === 0 ? [] : { label, mark, rows: kept, text: `${whole} \u00b7 ${label}` };
      }),
      xTicks: xs.ticks.map((value) => ({ at: xs.at(value), text: axisTick(x, value) })),
      yTicks: ys.ticks.map((value) => ({ at: ys.at(value), text: axisTick(y, value) })),
      // The axis, the zero where it is not the axis, and the reference
      rules: [
        0,
        ...(ys.ticks[0] < 0 ? [ys.at(0)] : []),
        ...(reference ? [ys.at(reference.value)] : []),
      ],
    };
  }, [rows, name, x, y, own, curves, reference, keys, pale, label, missing, only, noun]);

  if (!plot) return null;
  const { xs, ys, marks, whole } = plot;

  const pick = (area: Area): Narrowed => {
    const across = limitsOf(xs, ...area.x);
    const up = limitsOf(ys, ...area.y);
    const words = [limitWords(x, across), limitWords(y, up)].filter(Boolean).join(", ");
    return {
      rows: new Set(
        marks.flatMap((d) => (within(d.across, across) && within(d.up, up) ? d.mark.row : [])),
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
      curvesLabel={curves?.label}
      reference={
        reference && {
          at: ys.at(reference.value),
          label: reference.label,
          text: figure(reference.value, y.form),
        }
      }
      keys={plot.keys}
      count={plot.count}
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
