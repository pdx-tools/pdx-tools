import { useMemo, useRef, useState } from "react";
import type React from "react";
import { cx } from "class-variance-authority";
import { focusRing } from "@/components/game/focusRing";
import { dayNumber, startOfYear } from "@/lib/gameDate";
import type { DateComponents } from "@/lib/gameDate";
import { change, NOT_RECORDED } from "./forms";
import type { Form } from "./forms";
import { ReadLine, useNameWidth, usePlace } from "./MarkPlot";
import { nameLine } from "./names";
import { axisTick, step as roundStep } from "./scale";
import { setActions, useLitRow } from "./set";
import type { SubjectKind } from "./set";

/* In px */
const STRIP = 34;
const TOP = 17;
const BOTTOM = 20;
/** The most room that a name takes */
const NAME_MOST = 126;
/** Between two texts */
const APART = 6;
/** Two figures of leaps are at least so far apart. */
const LEAP_APART = 44;
const TICK_APART = 13;

/** How one figure changed in each year, from the first of the chart on. Null where the save does not tell. */
export interface YearRow {
  row: number;
  name: string;
  /** Its color in the game */
  colorHex: string;
  changes: readonly (number | null)[];
  /** Has no page to open */
  isPlain?: boolean;
}

/**
 * The values between which a scale of changes runs. It fits the common run of years, or one year
 * of a war would make all others flat, and has 0 on it.
 */
export function commonRange(values: readonly number[]): [low: number, high: number] {
  if (values.length === 0) return [0, 1];
  const sorted = values.toSorted((a, b) => a - b);
  const part = (share: number) => sorted[Math.round(share * (sorted.length - 1))];
  const [from, to] = [Math.min(0, part(0.04)), Math.max(0, part(0.96))];
  let [low, high] = [Math.min(0, sorted[0]), Math.max(0, sorted[sorted.length - 1])];
  if (high - low > 1.8 * (to - from)) {
    const room = (to - from) * 0.3 || 1;
    [low, high] = [Math.max(low, from - room), Math.min(high, to + room)];
  }
  const room = (high - low) * 0.06 || 1;
  return [low - room, high + room];
}

/**
 * The round values at the scale of a strip: 0, and those that have room beside it and each other,
 * the outer ones first, since they tell most of the bars.
 */
export function ticksOf(low: number, high: number, height: number): number[] {
  const every = roundStep(high - low, 4);
  const [first, last] = [Math.ceil(low / every), Math.floor(high / every)];
  const steps = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const ticks = [0];
  for (const step of steps.toSorted((a, b) => Math.abs(b) - Math.abs(a) || b - a)) {
    const isFree = (tick: number) =>
      (Math.abs(tick - step * every) / (high - low)) * height >= TICK_APART;
    if (ticks.every(isFree)) ticks.push(step * every);
  }
  return ticks;
}

/**
 * What changed from year to year: a strip of bars for each row, all on one scale. A leap past the
 * scale is cut at the edge of its strip, and has its figure. The figures at the right are of the
 * last whole year.
 */
export function YearBars({
  from,
  to,
  rows,
  kind,
  measure: label,
  form,
  own,
  mark,
  onOpen,
}: {
  from: DateComponents;
  to: DateComponents;
  rows: readonly YearRow[];
  kind: SubjectKind;
  measure: string;
  /** Of a change */
  form: Form;
  /** The row whose bars are full, such as the player's country */
  own?: number;
  /** The date that the rest of the page shows, if it is not the last */
  mark?: DateComponents;
  onOpen: (row: number) => void;
}) {
  const field = useRef<HTMLDivElement>(null);
  const place = usePlace(field);
  const measure = useNameWidth();
  const litRow = useLitRow(kind);
  const lit = rows.find(({ row }) => row === litRow);
  const [byTouch, setByTouch] = useState(false);
  /** The year that is read, from the first; null where only a strip is lit */
  const [read, setRead] = useState<number | null>(null);
  const [start, end] = [dayNumber(from), dayNumber(to)];
  const last = to.year - from.year - 1;
  const figure = (value: number | null | undefined) =>
    value == null ? NOT_RECORDED : change(value, form);

  const drawn = useMemo(() => {
    if (!place) return null;
    const all = rows.flatMap(({ changes }) => changes.filter((value) => value !== null));
    const [low, high] = commonRange(all);
    const at = (value: number) => Math.min(1, Math.max(0, (value - low) / (high - low)));
    const ticks = ticksOf(low, high, (place.height - TOP - BOTTOM) / rows.length).map((value) => ({
      value,
      text: value === 0 ? "0" : axisTick({ form, signed: true }, value),
    }));
    const left = Math.max(...ticks.map(({ text }) => measure(text, false))) + 6;
    const names = Math.min(NAME_MOST, Math.max(...rows.map(({ name }) => measure(name, true))));
    const figures = Math.max(
      ...rows.map(({ changes }) =>
        changes[last] == null ? 8 : measure(change(changes[last], form), true),
      ),
    );
    const right = place.width - names - figures - 24;
    const x = (day: number) => left + ((day - start) / (end - start)) * (right - left);
    const yearly = x(start + 365) - left;
    const height = (place.height - TOP - BOTTOM) / rows.length;
    const strips = rows.map(({ row, changes, ...rest }, i) => {
      const top = TOP + i * height;
      const y = (value: number) => top + 2 + (1 - at(value)) * (height - 4);
      const bars = changes.flatMap((value, year) => {
        if (value === null) return [];
        const [a, b] = [y(0), y(value)];
        const tall = Math.max(0.6, Math.abs(a - b));
        return { year, x: left + (year + 0.12) * yearly, y: Math.min(a, b), tall };
      });
      const leaps: { year: number; value: number }[] = [];
      changes
        .flatMap((value, year) =>
          value !== null && (value < low || value > high) ? { year, value } : [],
        )
        .toSorted((a, b) => Math.abs(b.value) - Math.abs(a.value))
        .forEach((leap) => {
          const isFree = ({ year }: typeof leap) =>
            Math.abs(year - leap.year) * yearly >= LEAP_APART;
          if (leaps.every(isFree)) leaps.push(leap);
        });
      return { ...rest, row, top, y, bars, leaps, figure: changes[last] };
    });
    const years: { year: number; x: number }[] = [];
    // The years at the ends start and stop there, and one between them has its middle at its place.
    const ofEnd = measure("1836", true) * 1.5 + APART;
    const stride = [10, 20].find((stride) => stride * yearly >= 34) ?? 25;
    for (let year = from.year + 1; year <= to.year; year++) {
      const at = x(startOfYear(year));
      if (year % stride === 0 && at - left > ofEnd && right - at > ofEnd)
        years.push({ year, x: at });
    }
    return { left, right, x, yearly, height, strips, ticks, years, bottom: place.height - BOTTOM };
  }, [place, measure, rows, form, from, to, start, end, last]);

  const light = (row: number | null) => setActions.light(row === null ? null : { kind, row });
  const find = (event: React.MouseEvent) => {
    if (!drawn) return { row: null, year: null };
    const { left, top } = event.currentTarget.getBoundingClientRect();
    const [px, py] = [event.clientX - left, event.clientY - top - TOP];
    const isIn = px >= drawn.left && px <= drawn.right;
    return {
      row: rows[Math.floor(py / drawn.height)]?.row ?? null,
      year: isIn ? Math.min(last, Math.floor((px - drawn.left) / drawn.yearly)) : null,
    };
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (lit && !lit.isPlain) onOpen(lit.row);
      return;
    }
    if (event.key === "Escape" && lit) {
      event.preventDefault();
      light(null);
      setRead(null);
      return;
    }
    const by = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    const along = { ArrowLeft: -1, ArrowRight: 1, Home: -last, End: last }[event.key];
    if (by === undefined && along === undefined) return;
    event.preventDefault();
    setByTouch(false);
    if (along !== undefined) setRead(Math.min(last, Math.max(0, (read ?? last) + along)));
    const here = lit ? rows.indexOf(lit) + (by ?? 0) : 0;
    light(rows[Math.min(rows.length - 1, Math.max(0, here))].row);
  };

  const year = read ?? last;
  const title = `${label}, change in each year since ${from.year}`;
  const faded = (row: number) => {
    if (lit) return row === lit.row ? undefined : "opacity-25";
    return own === undefined || row === own ? undefined : "opacity-70";
  };
  return (
    <section
      data-chart="leads"
      className="min-w-0 text-[12px] leading-4 text-ink-2"
      onBlur={(event) => {
        // The words and the name around the chart belong to it.
        if (event.currentTarget.contains(event.relatedTarget)) return;
        light(null);
        setRead(null);
      }}
    >
      <div
        ref={field}
        role="application"
        data-keys
        aria-roledescription="chart"
        aria-label={`${title}. Up and down go from one to the next, left and right through the years, Enter opens.`}
        tabIndex={0}
        className={cx("relative select-none", lit && !lit.isPlain && "cursor-pointer", focusRing)}
        style={{ height: Math.max(150, rows.length * STRIP + TOP + BOTTOM) }}
        onPointerMove={(event) => {
          if (event.pointerType === "touch") return;
          setByTouch(false);
          const { row, year } = find(event);
          light(row);
          setRead(year);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "touch") return;
          light(null);
          setRead(null);
        }}
        onClick={(event) => {
          const isTouch = (event.nativeEvent as PointerEvent).pointerType === "touch";
          const { row, year } = find(event);
          setByTouch(isTouch);
          if (!isTouch) {
            const pressed = rows.find((x) => x.row === row);
            if (pressed && !pressed.isPlain) onOpen(pressed.row);
            return;
          }
          light(row);
          setRead(year);
        }}
        onKeyDown={onKeyDown}
      >
        {drawn && place && (
          <div aria-hidden className="font-game-num tabular-nums">
            <svg width={place.width} height={place.height} fill="none" className="absolute">
              {lit && read !== null && (
                <rect
                  x={drawn.left + read * drawn.yearly}
                  y={TOP}
                  width={drawn.yearly}
                  height={drawn.bottom - TOP}
                  className="fill-hover"
                />
              )}
              <path
                d={drawn.years.map(({ x }) => `M${x},${TOP}V${drawn.bottom}`).join("")}
                className="stroke-hair"
              />
              {drawn.strips.map(({ row, y, bars, colorHex }) => (
                <g key={row}>
                  <path d={`M${drawn.left},${y(0)}H${drawn.right}`} className="stroke-edge" />
                  <g className={faded(row)} fill={colorHex}>
                    {bars.map(({ year, x, y, tall }) => (
                      <rect
                        key={year}
                        x={x}
                        y={y}
                        width={drawn.yearly * 0.76}
                        height={tall}
                        strokeWidth={0.5}
                        className="stroke-ink/35"
                      />
                    ))}
                  </g>
                </g>
              ))}
              <path
                d={`M${drawn.left},${TOP}V${drawn.bottom}M${drawn.right},${TOP}V${drawn.bottom}`}
                className="stroke-rule"
              />
              {mark && (
                <path
                  d={`M${drawn.x(dayNumber(mark))},4V${drawn.bottom}`}
                  strokeWidth={1.5}
                  className="stroke-ink"
                />
              )}
            </svg>
            <span className="absolute right-0 leading-[14px]">{to.year - 1}</span>
            {drawn.ticks.map(({ value, text }) => (
              <span
                key={value}
                className="absolute -translate-y-1/2 text-right"
                style={{ width: drawn.left - 6, top: drawn.strips[0].y(value) }}
              >
                {text}
              </span>
            ))}
            {drawn.years.map(({ year, x }) => (
              <span
                key={year}
                className="absolute -translate-x-1/2"
                style={{ left: x, top: drawn.bottom + 4 }}
              >
                {year}
              </span>
            ))}
            <span className="font-semibold text-ink">
              <span className="absolute" style={{ left: drawn.left, top: drawn.bottom + 4 }}>
                {from.year}
              </span>
              <span
                className="absolute -translate-x-full"
                style={{ left: drawn.right, top: drawn.bottom + 4 }}
              >
                {to.year}
              </span>
            </span>
            {drawn.strips.map(({ row, name, top, leaps, isPlain, figure: value }) => (
              <span key={row} className={cx("text-ink", lit && faded(row))}>
                {leaps.map(({ year, value }) => {
                  const x = drawn.left + (year + 1) * drawn.yearly;
                  // Before its bar where the plot ends
                  const isLate = x + measure(change(value, form), false) > drawn.right;
                  return (
                    <span
                      key={year}
                      className={cx(
                        "absolute text-[11px] leading-3 [text-shadow:0_0_2px_var(--paper-2),0_0_2px_var(--paper-2)]",
                        isLate && "-translate-x-full",
                      )}
                      style={{
                        left: isLate ? x - drawn.yearly - 2 : x + 2,
                        top: value > 0 ? top : top + drawn.height - 13,
                      }}
                    >
                      {change(value, form)}
                    </span>
                  );
                })}
                <span
                  className={cx(
                    "absolute right-0 flex items-center justify-between gap-2 whitespace-nowrap",
                    (row === own || row === lit?.row) && "font-semibold",
                  )}
                  style={{ left: drawn.right + 10, top, height: drawn.height }}
                >
                  <span className={cx("truncate leading-[15px]", !isPlain && nameLine)}>
                    {name}
                  </span>
                  <span>{figure(value)}</span>
                </span>
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="mt-0.5 flex">
        <ReadLine
          lit={
            lit && {
              name: lit.name,
              figures: `${figure(lit.changes[year])} during ${from.year + year}`,
            }
          }
          shown={null}
          count=""
          hint=""
          onOpen={byTouch && lit && !lit.isPlain ? () => onOpen(lit.row) : undefined}
        />
      </div>
    </section>
  );
}
