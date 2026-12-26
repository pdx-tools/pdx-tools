import { useMemo, useRef, useState } from "react";
import type React from "react";
import { cx } from "class-variance-authority";
import { useColorScheme } from "@/components/atlas/colorScheme";
import type { ColorScheme } from "@/components/atlas/colorScheme";
import { focusRing } from "@/components/game/focusRing";
import { addMonths, dayNumber, MONTH_ABBR } from "@/features/timeline/date";
import type { DateComponents } from "@/features/timeline/date";
import { Eu5Icon } from "../../components/icons/Eu5Icon";
import {
  figure,
  ReadLine,
  setActions,
  tick,
  useLitRow,
  useNameWidth,
  useOpen,
  usePlace,
} from "../../panel";
import { useEu5SaveDate } from "../../store";
import type { Tables } from "../../tables";
import { useEu5Trigger } from "../../useEu5Trigger";
import { leaders, sinceTraded } from "./figures";
import type { Market } from "./figures";

/** A save also keeps the months in which the game sets up its markets, whose prices nobody paid. */
const CAMPAIGN_START = dayNumber({ year: 1337, month: 4, day: 1 });
/** The part of all that was bought which a named good has at least. The prices of others jump with a few ducats. */
const TRADED = 0.001;
/** A good moved if its mean of twelve months did by this factor. */
const MOVED = 1.05;

/**
 * As many tones as there are names at most, each apart from every other one, also for the
 * color blind. The game has several goods in one olive, and coal, tar and coffee in near black.
 */
const TONES: Record<ColorScheme, readonly string[]> = {
  light: ["#1da12b", "#86111b", "#6d6a00", "#aa75f8", "#df6b93", "#75007f", "#745a83", "#1c49be"],
  dark: ["#3567de", "#cd7671", "#639bb4", "#23d2a2", "#85700b", "#b1389b", "#d496f9", "#e1ab23"],
};

/** Values for the lines across, those that matter most first */
const ROUND = [1, 0.5, 2, 0.2, 5, 0.75, 1.5, 3, 0.3, 10, 0.1, 20];

/* In px */
const AXIS = 38;
const TOP = 8;
const BOTTOM = 22;
const EMBLEM = 16;
/** From an end of a line to its emblem */
const LEAD = 8;
/** Beside the plot, where the goods without a line have their ticks */
const STUB = 9;
const LINE = 15;
const REACH = { mouse: 16, touch: 28 };

/** The prices of a good over its base price, one a month. It can start later than the chart, and ends with it. */
interface Course {
  row: number;
  name: string;
  values: number[];
  now: number;
  /** Ducats of last month */
  bought: number;
}

/** From the lowest mean of a year to the highest. A price that only shakes has a small one. */
function drift(values: readonly number[]): number {
  const over = Math.min(12, Math.ceil(values.length / 2));
  const means = values
    .slice(over - 1)
    .map((_, i) => values.slice(i, i + over).reduce((sum, value) => sum + value, 0) / over);
  return Math.max(...means) / Math.min(...means);
}

/** The goods that moved most, the two dearest and the cheapest: eight at most */
function standouts(courses: readonly Course[]): number[] {
  const all = courses.reduce((sum, { bought }) => sum + bought, 0);
  const traded = courses.filter(({ bought }) => bought >= all * TRADED);
  const moved = ({ values }: Course) => {
    const by = drift(values);
    return by < MOVED ? null : by;
  };
  return [
    ...new Set([
      ...leaders(traded, 5, moved),
      ...leaders(traded, 2, ({ now }) => now),
      ...leaders(traded, 1, ({ now }) => -now),
    ]),
  ];
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** To each good the free tone that is nearest to its color in the game */
function tonesOf(rows: readonly number[], goods: Tables["trade"]["goods"], scheme: ColorScheme) {
  const free = [...TONES[scheme]];
  return new Map(
    // In the order of the table, not of the rank: a good then has the same tone on most pages.
    rows
      .toSorted((a, b) => a - b)
      .map((row) => {
        const color = rgb(goods[row].colorHex);
        const away = free.map((tone) => Math.hypot(...rgb(tone).map((c, i) => c - color[i])));
        return [row, free.splice(away.indexOf(Math.min(...away)), 1)[0]];
      }),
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

const monthName = ({ year, month }: DateComponents) => `${MONTH_ABBR[month]} ${year}`;
const percent = (value: number) => figure(value, "percent");

/**
 * What buyers in these markets paid for each good against its base price, over the months that
 * the save keeps. The goods that stand out are lines, and each other one is a tick at its
 * price of today.
 */
export function PriceChart({
  trade,
  markets,
  market,
}: {
  trade: Tables["trade"];
  markets: readonly Market[];
  /** Where a good opens, if not in the world */
  market?: number;
}) {
  const saveDate = useEu5SaveDate();
  const { data, error } = useEu5Trigger(
    ({ queries }) => queries.getPriceHistories(markets.map(({ row }) => row)),
    [markets],
  );
  if (error) throw error;
  const chart = useMemo(() => {
    if (!data) return undefined;
    const months = Math.max(0, ...data.map(({ price }) => price.length));
    const at = Array.from({ length: months }, (_, i) => addMonths(saveDate, i - months + 1)).filter(
      (date) => dayNumber(date) >= CAMPAIGN_START,
    );
    const courses = data.flatMap(({ good, units, price }): Course | [] => {
      const base = trade.basePrice[good];
      const values = sinceTraded(price.slice(-at.length), base).map((ducats) => ducats / base);
      if (values.length < 2) return [];
      const now = values[values.length - 1];
      const bought = units * price[price.length - 1];
      return { row: good, name: trade.goods[good].name, values, now, bought };
    });
    return { at, courses, named: standouts(courses) };
  }, [data, trade, saveDate]);

  // The chart keeps its room while its prices are read.
  if (!chart) return <div aria-busy data-chart="leads" className={cx(wide, "h-[310px]")} />;
  if (chart.at.length < 2 || chart.courses.length === 0) return null;
  return <Plot {...chart} goods={trade.goods} market={market} />;
}

/** Over both halves of a wide panel, whose first table it follows in a narrow one */
const wide = "@min-[920px]/inset:order-first @min-[920px]/inset:col-span-2";

function Plot({
  at,
  courses,
  named,
  goods,
  market,
}: {
  /** The first of each month */
  at: readonly DateComponents[];
  courses: readonly Course[];
  /** The rows that have a line */
  named: readonly number[];
  goods: Tables["trade"]["goods"];
  market?: number;
}) {
  const open = useOpen();
  const field = useRef<HTMLDivElement>(null);
  const place = usePlace(field);
  const measure = useNameWidth();
  const scheme = useColorScheme();
  const litRow = useLitRow("good");
  const [byTouch, setByTouch] = useState(false);
  /** The month that the reader is at, or null where only the good is lit */
  const [step, setStep] = useState<number | null>(null);
  const last = at.length - 1;
  const lit = courses.find(({ row }) => row === litRow);

  const tones = useMemo(() => tonesOf(named, goods, scheme), [named, goods, scheme]);
  const drawn = useMemo(() => {
    if (!place) return null;
    const names = Math.max(...courses.map(({ name }) => measure(name, true)));
    const left = AXIS + EMBLEM + LEAD;
    const right = place.width - names - EMBLEM - LEAD - STUB - 6;
    const height = place.height - TOP - BOTTOM;
    let [low, high] = [1, 1];
    for (const { values } of courses)
      for (const value of values) [low, high] = [Math.min(low, value), Math.max(high, value)];
    // On a log scale half the base price is as far from it as double.
    const [from, to] = [Math.log(low / 1.04), Math.log(high * 1.04)];
    const y = (value: number) => TOP + (height * (to - Math.log(value))) / (to - from);
    const x = (month: number) => left + ((right - left) * month) / last;
    const lines = courses.map((course) => {
      const first = last + 1 - course.values.length;
      const points = course.values.map((value, i) => ({ x: x(first + i), y: y(value) }));
      return {
        ...course,
        first,
        points,
        path: points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" "),
      };
    });
    const front = named.flatMap((row) => lines.filter((line) => line.row === row));
    const ends = (at: number) =>
      placeEnds(
        front.map(({ row, name, points }) => ({ row, name, y: points.at(at)?.y ?? 0 })),
        TOP + height,
      );
    const yTicks: number[] = [];
    for (const value of ROUND)
      if (value >= low && value <= high && yTicks.every((t) => Math.abs(y(t) - y(value)) > 24))
        yTicks.push(value);
    const yearly = (12 * (right - left)) / last;
    const every = [1, 2].find((step) => step * yearly >= 44) ?? 4;
    const years = at.flatMap(({ year, month }, i) =>
      month === 1 && year % every === 0 && x(i) < right - 12 ? { year, x: x(i) } : [],
    );
    return {
      left,
      right,
      bottom: TOP + height,
      x,
      y,
      lines,
      front,
      others: lines.filter(({ row }) => !named.includes(row)),
      starts: ends(0),
      ends: ends(-1),
      yTicks,
      years,
    };
  }, [place, measure, courses, named, at, last]);

  const light = (row: number | null) =>
    setActions.light(row === null ? null : { kind: "good", row });

  /** The good and the month at the pointer */
  const find = (event: React.MouseEvent, reach: number) => {
    if (!drawn) return { row: null, month: null };
    const { left: atLeft, top: atTop } = event.currentTarget.getBoundingClientRect();
    const [px, py] = [event.clientX - atLeft, event.clientY - atTop];
    const { left, right, front, lines } = drawn;
    const month = Math.round((last * (px - left)) / (right - left));
    const isIn = month >= 0 && month <= last;
    const name = (event.target as Element).closest<HTMLElement>("[data-good]")?.dataset.good;
    if (name !== undefined) return { row: Number(name), month: null };
    let row: number | null = null;
    let least = reach;
    // A good without a line is found at its tick, beside the plot.
    for (const { row: good, points } of px > right ? lines : front)
      for (const point of px > right ? points.slice(-1) : points) {
        const away = Math.hypot(px > right ? 0 : point.x - px, point.y - py);
        if (away < least) [row, least] = [good, away];
      }
    return { row, month: isIn ? month : null };
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Enter") {
      event.preventDefault();
      if (lit) open.good(lit.row, market);
      return;
    }
    const by = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    const months = { ArrowLeft: -12, ArrowRight: 12, Home: -last, End: last }[event.key];
    if (by === undefined && months === undefined) return;
    event.preventDefault();
    setByTouch(false);
    const order = courses.toSorted((a, b) => b.now - a.now);
    const here = lit ?? order[0];
    if (months !== undefined) setStep(Math.min(last, Math.max(0, (step ?? last) + months)));
    // Without a light, an arrow shows where it starts.
    const next = order[order.indexOf(here) + (lit && by ? by : 0)] ?? here;
    light(next.row);
  };

  const litLine = lit && drawn?.lines.find(({ row }) => row === lit.row);
  /** The name of a lit good without a line of its own, which takes the place of those that it meets */
  const litTop =
    litLine && !named.includes(litLine.row)
      ? litLine.points[litLine.points.length - 1].y - LINE / 2
      : null;
  const month = lit ? Math.max(step ?? 0, last + 1 - lit.values.length) : last;
  const then = lit?.values[month - last - 1 + lit.values.length];
  const readOut =
    lit && then !== undefined
      ? `${percent(lit.now)} now${month === last ? "" : `, ${percent(then)} in ${monthName(at[month])}`}`
      : "";
  const title = `% of base price since ${at[0].year}`;
  const faded = lit ? "opacity-25" : undefined;

  return (
    <section data-chart="leads" className={cx("min-w-0 text-[12px] leading-4 text-ink-2", wide)}>
      <h2 className="sr-only">{title}</h2>
      <div className="mb-1 flex min-h-5 items-center justify-between gap-3">
        <span>% of base price</span>
        {courses.length > named.length && (
          <span className="flex items-center gap-[5px] whitespace-nowrap">
            <span aria-hidden className="w-2 border-t-[1.5px] border-mark" />
            Other goods
          </span>
        )}
      </div>
      <div
        ref={field}
        // The arrows are the chart's own, so a screen reader hands them over.
        role="application"
        data-keys
        aria-roledescription="chart"
        aria-label={`${title}. Up and down go from good to good, left and right from year to year, Enter opens.`}
        tabIndex={0}
        className={cx("relative h-[270px] select-none", lit && "cursor-pointer", focusRing)}
        onPointerMove={(event) => {
          if (event.pointerType === "touch") return;
          setByTouch(false);
          const { row, month } = find(event, REACH.mouse);
          light(row);
          setStep(month);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType === "touch") return;
          light(null);
          setStep(null);
        }}
        onClick={(event) => {
          const isTouch = (event.nativeEvent as PointerEvent).pointerType === "touch";
          const { row, month } = find(event, isTouch ? REACH.touch : REACH.mouse);
          setByTouch(isTouch);
          if (!isTouch && row !== null) open.good(row, market);
          else {
            light(row);
            setStep(month);
          }
        }}
        onKeyDown={onKeyDown}
        onBlur={(event) => {
          // The name under the chart opens it for a finger.
          if (event.currentTarget.parentElement?.contains(event.relatedTarget)) return;
          light(null);
          setStep(null);
        }}
      >
        {drawn && place && (
          <div aria-hidden>
            <svg width={place.width} height={place.height} fill="none" className="absolute">
              {drawn.yTicks.map((value) => (
                <line
                  key={value}
                  x1={drawn.left}
                  x2={drawn.right}
                  y1={drawn.y(value)}
                  y2={drawn.y(value)}
                  strokeDasharray={value === 1 ? "4 3" : undefined}
                  className={value === 1 ? "stroke-ink" : "stroke-hair"}
                />
              ))}
              <path
                d={`M${drawn.left},${drawn.bottom}H${drawn.right}${drawn.years.map(({ x }) => `M${x},${drawn.bottom}v4`).join("")}`}
                className="stroke-edge"
              />
              <g className={faded}>
                <path
                  d={drawn.others
                    .map(
                      ({ points }) =>
                        `M${drawn.right + 1},${points[points.length - 1].y}h${STUB - 1}`,
                    )
                    .join("")}
                  strokeWidth={1.5}
                  className="stroke-mark"
                />
                {/* Paper around a line parts it from those that it crosses. */}
                {drawn.front.toReversed().map(({ row, path }) => (
                  <g key={row} strokeLinejoin="round">
                    <polyline points={path} strokeWidth={5} className="stroke-paper-2" />
                    <polyline points={path} strokeWidth={2} stroke={tones.get(row)} />
                  </g>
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
              {litLine && (
                <g strokeLinejoin="round">
                  {step !== null && (
                    <line
                      x1={drawn.x(month)}
                      x2={drawn.x(month)}
                      y1={TOP}
                      y2={drawn.bottom}
                      className="stroke-edge"
                    />
                  )}
                  <polyline points={litLine.path} strokeWidth={6} className="stroke-paper-2" />
                  <polyline
                    points={litLine.path}
                    strokeWidth={2.5}
                    stroke={tones.get(litLine.row) ?? "var(--ink)"}
                  />
                  {step !== null && (
                    <circle
                      cx={drawn.x(month)}
                      cy={litLine.points[month - litLine.first].y}
                      r={4}
                      strokeWidth={1.5}
                      fill={tones.get(litLine.row) ?? "var(--ink)"}
                      className="stroke-paper-2"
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
                  style={{ width: AXIS - 6, top: drawn.y(value) }}
                >
                  {tick(value, "percent")}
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
              {drawn.starts.map(({ row, top }) => (
                <GoodEnd
                  key={row}
                  good={goods[row]}
                  row={row}
                  place={{ left: AXIS, top }}
                  className={lit?.row === row ? undefined : faded}
                />
              ))}
              {drawn.ends
                .filter(({ top }) => litTop === null || Math.abs(top - litTop) >= LINE)
                .map(({ row, name, top }) => (
                  <GoodEnd
                    key={row}
                    good={goods[row]}
                    row={row}
                    place={{ left: drawn.right + STUB + LEAD, top }}
                    className={lit?.row === row ? "font-semibold" : faded}
                  >
                    {name}
                  </GoodEnd>
                ))}
              {litLine && litTop !== null && (
                <GoodEnd
                  good={goods[litLine.row]}
                  row={litLine.row}
                  place={{ left: drawn.right + STUB + LEAD, top: litTop }}
                  className="font-semibold"
                >
                  {litLine.name}
                </GoodEnd>
              )}
            </span>
          </div>
        )}
      </div>
      <div className="mt-0.5 flex">
        <ReadLine
          lit={lit && { name: lit.name, figures: readOut }}
          shown={null}
          count=""
          hint=""
          onOpen={byTouch && lit ? () => open.good(lit.row, market) : undefined}
        />
      </div>
    </section>
  );
}

function GoodEnd({
  good,
  row,
  place,
  className,
  children,
}: {
  good: Tables["trade"]["goods"][number];
  row: number;
  place: { left: number; top: number };
  className?: string;
  /** Its name, at the right end */
  children?: string;
}) {
  return (
    <span
      data-good={row}
      className={cx(
        "absolute flex h-[15px] items-center gap-1 whitespace-nowrap text-ink",
        className,
      )}
      style={place}
    >
      <Eu5Icon family="goods" id={good.key} alt="" size="sm" className="shrink-0" />
      {children}
    </span>
  );
}
