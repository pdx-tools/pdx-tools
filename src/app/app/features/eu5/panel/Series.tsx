import { useMemo, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent, ReactNode } from "react";
import { cx } from "class-variance-authority";
import { focusRing } from "@/components/game/focusRing";
import { EChart } from "@/components/viz";
import type { EChartsOption } from "@/components/viz";
import { useChartChrome } from "@/components/viz/echartsTheme";
import {
  DAYS_PER_YEAR,
  dateFromDayNumber,
  formatLongDate,
  startOfYear,
  yearOf,
} from "@/features/timeline/date";
import { figure, NOT_RECORDED, tick } from "./forms";
import type { Form } from "./forms";
import { nameWidth, usePlace } from "./MarkPlot";
import { dayPlace, linePoints, placeNotes } from "./marks";
import type { Note } from "./marks";
import { nameLine } from "./names";
import { useKept } from "./nav";
import { ShowAll } from "./ShowAll";
import { seriesScale } from "./scale";
import type { Scale } from "./scale";

export interface SeriesLine {
  name: string;
  /** One for each date; null when that save does not record it */
  values: readonly (number | null)[];
}

/** A subject and its line among small multiples */
export interface SmallChart extends SeriesLine {
  row: number;
  emblem?: ReactNode;
  open?: () => void;
  /** The own one */
  strong?: boolean;
}

interface SeriesProps {
  /** The dates of the values, in days, from the first to the last */
  at: readonly number[];
  /** Two at most in one plot, in one unit */
  lines: readonly SeriesLine[];
  form: Form;
  /** A dashed line, such as a base price */
  reference?: { value: number; label: string };
  notes?: readonly Note[];
}

/** Past this one a rank says nothing more: "100+". */
const LAST_RANK = 100;
/** Up to this many points show their dots, since the saves lie apart. */
const DOTS = 40;

/** A point without a neighbor, which a line does not draw */
const isAlone = (points: readonly [number, number | null][], i: number) =>
  points[i][1] !== null &&
  (points[i - 1]?.[1] ?? null) === null &&
  (points[i + 1]?.[1] ?? null) === null;

const valueText = (value: number | null | undefined, form: Form) =>
  value == null
    ? NOT_RECORDED
    : form === "rank" && value > LAST_RANK
      ? `${LAST_RANK}+`
      : figure(value, form);

/** A round year near the middle of a long line, or null */
function middleYear(first: number, last: number): number | null {
  const span = last - first;
  const every = [100, 50, 20, 10].find((years) => years * 2 <= span);
  return every === undefined ? null : Math.round((first + last) / 2 / every) * every;
}

/** The power of ten in the middle of these lines on a log scale, for the line across small plots */
export function middleDecade(lines: readonly Pick<SeriesLine, "values">[]): number {
  const values = lines
    .flatMap((line) => line.values)
    .filter((v) => v !== null && v > 0) as number[];
  if (values.length === 0) return 1;
  const logs = values.map(Math.log10);
  return 10 ** Math.round((Math.min(...logs) + Math.max(...logs)) / 2);
}

/** Whether at least one line carries a plottable value */
const hasValues = (lines: readonly Pick<SeriesLine, "values">[], log?: boolean) =>
  lines.some((line) => line.values.some((v) => v !== null && (!log || v > 0)));

/** A single reference tick across small multiples, on either a log or a linear scale */
export function middleMark(
  lines: readonly Pick<SeriesLine, "values">[],
  form: Form,
  log?: true,
): number {
  if (log) return middleDecade(lines);
  const { ticks } = seriesScale(lines, { form });
  return ticks[Math.floor(ticks.length / 2)] ?? 0;
}
/** How it got here: one line, or two in one unit. The last point is the save's date. */
export function Series(props: SeriesProps) {
  const { lines, form, reference } = props;
  const ok = props.at.length >= 2 && (hasValues(lines) || reference !== undefined);
  const scale = useMemo(
    () => (ok ? seriesScale(lines, { form, reference: reference?.value }) : null),
    [ok, lines, form, reference],
  );
  if (!scale) return null;
  return <Plot {...props} scale={scale} height={104} />;
}

/** The same series for several subjects on one scale */
export function Multiples({
  at,
  lines,
  form,
  log,
  mark,
  top = Infinity,
}: Pick<SeriesProps, "at" | "form"> & {
  lines: readonly SmallChart[];
  /** For growth over centuries */
  log?: true;
  /** The lines after these wait behind "Show all". */
  top?: number;
  /** The value of the only line across, printed at that of the first plot */
  mark: number;
}) {
  const [open, setOpen] = useKept("small charts: open", false);
  const ok = at.length >= 2 && hasValues(lines, log);
  // One scale also for those that wait, so that nothing changes as they come
  const scale = useMemo(
    () => (ok ? seriesScale(lines, { form, log }) : null),
    [ok, lines, form, log],
  );
  if (!scale) return null;
  const drawn = open ? lines : lines.slice(0, top);
  const charts = (
    <div
      className={cx(
        "grid grid-cols-2 gap-x-6 gap-y-3 @max-[420px]/panel:gap-x-3.5 @min-[680px]/panel:grid-cols-4",
        // The years stand once, under the last plot of each column.
        "[&>:not(:nth-last-child(-n+2))_[data-years]]:hidden @min-[680px]/panel:[&>:nth-last-child(-n+4)_[data-years]]:flex",
      )}
    >
      {drawn.map((line, i) => (
        <div key={line.row}>
          <div
            className={cx(
              "flex h-8 items-center gap-[7px] @max-[420px]/panel:font-game-num pointer-coarse:h-11",
              line.strong && "font-semibold",
            )}
          >
            {line.emblem}
            {line.open ? (
              <button
                type="button"
                onClick={line.open}
                className={cx("min-w-0 truncate", nameLine, focusRing)}
              >
                {line.name}
              </button>
            ) : (
              <span className="min-w-0 truncate">{line.name}</span>
            )}
            <span className="ml-auto font-game-num whitespace-nowrap tabular-nums">
              {line.values[0] != null && (
                <span className="font-normal text-ink-2 @max-[460px]/panel:hidden">
                  {valueText(line.values[0], form)} to{" "}
                </span>
              )}
              {valueText(line.values.at(-1), form)}
            </span>
          </div>
          <Plot
            at={at}
            form={form}
            lines={[line]}
            scale={scale}
            height={56}
            mark={mark}
            isFirst={i === 0}
          />
        </div>
      ))}
    </div>
  );
  if (lines.length <= top) return charts;
  return (
    <>
      {charts}
      <ShowAll open={open} onClick={() => setOpen(!open)} className="mt-1">
        {open ? `Show ${top}` : `Show all ${lines.length}`}
      </ShowAll>
    </>
  );
}

const plotText = "font-game-num text-[12px] leading-[14px] tabular-nums";

function Plot({
  at,
  lines,
  form,
  reference,
  notes = [],
  scale,
  height,
  mark,
  isFirst = true,
}: SeriesProps & {
  scale: Scale;
  height: number;
  /** In a small plot, the only line across */
  mark?: number;
  /** Only the first of several plots prints the value of its line. */
  isFirst?: boolean;
}) {
  const small = mark !== undefined;
  const field = useRef<HTMLDivElement>(null);
  const place = usePlace(field);
  const chrome = useChartChrome();
  const [point, setPoint] = useState<number | null>(null);
  const width = place?.width ?? 0;
  const first = at[0];
  const last = at[at.length - 1];
  const paths = useMemo(
    () => lines.map((line) => linePoints(at, line.values, scale)),
    [at, lines, scale],
  );
  const top = (value: number) => 1 - scale.at(value);
  const middle = small ? null : middleYear(yearOf(first), yearOf(last));

  const option = useMemo(
    (): EChartsOption => ({
      animation: false,
      grid: { left: 4, right: 4, top: 4, bottom: 4, outerBoundsMode: "none" },
      xAxis: { type: "value", min: 0, max: 1, show: false },
      yAxis: { type: "value", min: 0, max: 1, show: false },
      series: paths.map((points, i) => ({
        type: "line",
        silent: true,
        data: points.map((value, k) => ({
          value,
          symbolSize: at.length <= DOTS || isAlone(points, k) ? 5 : 0,
        })),
        symbol: "circle",
        lineStyle: { width: 1.5, color: i === 0 ? chrome.ink.primary : chrome.mark },
        itemStyle: { color: i === 0 ? chrome.ink.primary : chrome.mark },
        z: 3 - i,
      })),
    }),
    [paths, at, chrome],
  );

  // Two lines carry their names at their right ends, where they are kept apart.
  const ends =
    lines.length < 2
      ? []
      : lines
          .map((line, i) => ({ name: line.name, i, y: (1 - (paths[i].at(-1)?.[1] ?? 0)) * height }))
          .sort((a, b) => a.y - b.y);
  if (ends.length === 2) {
    const push = Math.max(0, 15 - (ends[1].y - ends[0].y)) / 2;
    ends[0].y -= push;
    ends[1].y += push;
  }
  const right = Math.max(0, ...ends.map(({ name }) => nameWidth(name, false) + 12));

  const said = placeNotes(
    notes.map((note) => ({ ...note, x: dayPlace(at, note.at) })),
    width,
    (text) => nameWidth(text, false),
  );
  const line = paths[0];
  const heightAt = (x: number) => {
    const near = line.reduce<[number, number | null] | null>(
      (best, p) =>
        p[1] !== null && (!best || Math.abs(p[0] - x) < Math.abs(best[0] - x)) ? p : best,
      null,
    );
    return (1 - (near?.[1] ?? 0)) * height;
  };

  const words = (i: number) =>
    `${formatLongDate(dateFromDayNumber(at[i]))}: ${lines
      .map(({ name, values }) =>
        lines.length > 1 ? `${name} ${valueText(values[i], form)}` : valueText(values[i], form),
      )
      .join(", ")}`;
  const nearest = (x: number) =>
    at.reduce(
      (best, day, i) =>
        Math.abs(dayPlace(at, day) - x) < Math.abs(dayPlace(at, at[best]) - x) ? i : best,
      0,
    );
  const readAt = (event: PointerEvent) => {
    const box = event.currentTarget.getBoundingClientRect();
    setPoint(nearest((event.clientX - box.left) / box.width));
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const from = point ?? at.length - 1;
    const next = {
      ArrowLeft: Math.max(0, from - 1),
      ArrowRight: Math.min(at.length - 1, from + 1),
      Home: 0,
      End: at.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setPoint(next);
  };

  const refTop = reference && top(reference.value) * height;
  // The label of the reference stands on the side where the first third of the line does not.
  const refUnder =
    refTop !== undefined &&
    line
      .slice(0, Math.ceil(line.length / 3))
      .some(([, y]) => y !== null && (1 - y) * height < refTop && (1 - y) * height > refTop - 18);

  // Its label then stands over the plot.
  const isRefOnTop = refTop !== undefined && !refUnder && refTop < 14;

  return (
    <div
      className="text-[12px] leading-4 text-ink-2"
      style={{ paddingLeft: small ? 0 : 38, paddingRight: right }}
    >
      {said.length > 0 && (
        <div className="relative h-[18px]">
          {said.map(({ at, text, left }) => (
            <span key={at} className="absolute px-1 whitespace-nowrap" style={{ left }}>
              {text}
            </span>
          ))}
        </div>
      )}
      <div
        ref={field}
        role="slider"
        aria-orientation="horizontal"
        aria-label={lines.map(({ name }) => name).join(" and ")}
        aria-valuemin={0}
        aria-valuemax={at.length - 1}
        aria-valuenow={point ?? at.length - 1}
        aria-valuetext={words(point ?? at.length - 1)}
        tabIndex={0}
        className={cx(
          "relative touch-pan-y touch-pinch-zoom select-none",
          !small && said.length === 0 && (isRefOnTop ? "mt-6" : "mt-2.5"),
          focusRing,
        )}
        style={{ height }}
        onKeyDown={onKeyDown}
        onBlur={() => setPoint(null)}
        onPointerMove={readAt}
        onPointerDown={readAt}
        // The finger scrolls the panel, and does not read.
        onPointerCancel={() => setPoint(null)}
        onPointerLeave={(event) => event.pointerType !== "touch" && setPoint(null)}
      >
        {/* A log scale begins at the least value, which can lie under its first tick. */}
        {(scale.log || small) && (
          <span aria-hidden className="absolute inset-x-0 bottom-0 border-t border-edge" />
        )}
        {(small ? [mark] : scale.ticks).map((value, i) => {
          const base = !small && !scale.log && i === (form === "rank" ? scale.ticks.length - 1 : 0);
          const isEnd = i === 0 || i === scale.ticks.length - 1;

          return (
            <span
              key={value}
              aria-hidden
              className={cx("absolute inset-x-0 border-t", base ? "border-edge" : "border-hair")}
              style={{ top: `${top(value) * 100}%` }}
            >
              {small && isFirst && (
                <span
                  className={cx(
                    plotText,
                    "absolute left-0 [text-shadow:0_0_2px_var(--paper-2),0_0_2px_var(--paper-2)]",
                    // Under it are the years.
                    (1 - top(value)) * height < 16 ? "bottom-px" : "top-px",
                  )}
                >
                  {tick(value, form)}
                </span>
              )}
              {!small && (isEnd || scale.ticks.length <= 4 || i % 2 === 0) && (
                <span className={cx(plotText, "absolute right-full mr-1.5 -translate-y-1/2")}>
                  {tick(value, form)}
                </span>
              )}
            </span>
          );
        })}
        {said.map(({ at, x }) => (
          <span
            key={at}
            aria-hidden
            className="absolute top-0 border-l border-edge"
            style={{ left: `${x * 100}%`, height: heightAt(x) }}
          />
        ))}
        {reference && refTop !== undefined && (
          <span
            className="absolute inset-x-0 border-t border-dashed border-ink"
            style={{ top: refTop }}
          >
            <span
              className={cx(
                "absolute left-0 bg-paper-2 pr-1.5 whitespace-nowrap text-ink",
                refUnder ? "top-0.5" : "bottom-px",
              )}
            >
              {reference.label}{" "}
              <b className="font-game-num font-semibold">{figure(reference.value, form)}</b>
            </span>
          </span>
        )}
        <EChart option={option} className="pointer-events-none absolute -inset-1" style={{}} />
        {ends.map(({ name, i, y }) => (
          <span
            key={name}
            className={cx(
              "absolute left-full ml-1.5 -translate-y-1/2 whitespace-nowrap",
              i === 0 && "text-ink",
            )}
            style={{ top: y }}
          >
            {name}
          </span>
        ))}
        {point !== null && place && (
          <PointBox x={dayPlace(at, at[point]) * width} width={width + right}>
            {words(point)}
          </PointBox>
        )}
      </div>
      <div
        aria-hidden
        data-years
        className={cx("relative flex h-[18px] justify-between leading-[18px]", plotText)}
      >
        <span>{yearOf(first)}</span>
        {middle !== null && (
          <span
            className="absolute -translate-x-1/2"
            style={{ left: `${dayPlace(at, startOfYear(middle)) * 100}%` }}
          >
            {middle}
          </span>
        )}
        {last - first >= DAYS_PER_YEAR && <span>{yearOf(last)}</span>}
      </div>
    </div>
  );
}

/** The value under the pointer, on the axis, so that it covers neither the plot nor what stands above */
export function PointBox({ x, width, children }: { x: number; width: number; children: string }) {
  const half = nameWidth(children, false) / 2 + 9;
  const at = half * 2 > width ? width / 2 : Math.min(width - half, Math.max(half, x));
  return (
    <>
      <span aria-hidden className="absolute inset-y-0 border-l border-edge" style={{ left: x }} />
      <span
        aria-hidden
        className="absolute top-full z-10 mt-px -translate-x-1/2 border border-ink bg-paper-2 px-[7px] text-[12px] leading-4 whitespace-nowrap text-ink"
        style={{ left: at }}
      >
        {children}
      </span>
    </>
  );
}
