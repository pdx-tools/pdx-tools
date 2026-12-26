import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type React from "react";
import type { ReactNode } from "react";
import { cx } from "class-variance-authority";
import { usePointerDrag } from "@/components/atlas/usePointerDrag";
import { focusRing } from "@/components/game/focusRing";
import { EChart } from "@/components/viz";
import type { EChartsOption } from "@/components/viz";
import { useChartChrome } from "@/components/viz/echartsTheme";
import { formatInt } from "@/lib/format";
import { useEu5SelectionState } from "../store";
import { Cross } from "./icons";
import { placeNames } from "./labels";
import type { Box, NameWish } from "./labels";
import { areaOf, markAt, markByKey, pxOf } from "./marks";
import type { Area, Mark } from "./marks";
import { nameLine } from "./names";
import { isAdding, useAdd } from "./nav";
import type { Modifiers } from "./nav";
import { setActions, useLitRow, useNarrowed } from "./set";
import type { Narrowed, SubjectKind } from "./set";

export interface PlotMark extends Mark {
  look: "plain" | "ring" | "pale";
  own: boolean;
  /** Its value is past this end of the axis, where it stands. */
  past?: "up" | "down";
  /** Its figures, for the line under the plot */
  figures: string;
}

export interface Tick {
  at: number;
  text: string;
}

export interface Key {
  label: string;
  mark?: "ring";
  rows: ReadonlySet<number>;
  /** What a press leaves, after its number */
  text: string;
}

export interface Count {
  /** Under the plot: "120 of 990 countries", and nothing where all are drawn */
  line: string;
  /**
   * For a reader who does not see the axes: "120 of 990 countries, from 500K people,
   * 12 under 10 ducats, 3 not recorded". The first limit is that of the chart, and the
   * next say how many more they leave out.
   */
  full: string;
}

/** One value for all renders, since memos depend on it */
const NO_RULES: readonly number[] = [];
const NO_CURVES: readonly { text: string; points: [number, number][] }[] = [];
const PLOT_FONT = '"Sofia Sans Semi Condensed", "Sofia Sans", sans-serif';
const axisText = "font-game-num text-[12px] leading-[14px] tabular-nums";
const TOP = 8;
const BOTTOM = 22;
/** So few marks are persons or a selection, whose names are all wanted and get more room. */
const FEW = 30;
/** Between the edge of a box and the names in it, in px */
const INSET = 3;
/** The canvas goes this far past the plot, for a label at its end */
const EDGE = 12;

/** The height of the bar at the foot of the own block, and its least width */
const OWN_BAR = 5;

const inPlot = (value: number) => Math.min(1, Math.max(0, value));

/** A press on a trackpad moves by a few pixels. */
export const SLIP = 6;
/** How near a pointer must be to a mark, in px */
const REACH = { mouse: 14, pen: 14, touch: 26 };

/** The place of an element in its parent, in px */
export function usePlace(element: React.RefObject<HTMLElement | null>) {
  const [place, setPlace] = useState<{
    width: number;
    height: number;
    left: number;
    right: number;
  } | null>(null);
  useLayoutEffect(() => {
    const el = element.current;
    if (!el) return;
    const read = () => {
      const { clientWidth: width, clientHeight: height, offsetLeft: left } = el;
      if (width === 0) return;
      const right = (el.offsetParent?.clientWidth ?? width) - left - width;
      setPlace((old) =>
        old?.width === width && old.height === height && old.left === left && old.right === right
          ? old
          : { width, height, left, right },
      );
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [element]);
  return place;
}

let canvas: CanvasRenderingContext2D | null | undefined;
export function nameWidth(text: string, strong: boolean): number {
  canvas ??= document.createElement("canvas").getContext("2d");
  if (!canvas) return text.length * 6;
  canvas.font = `${strong ? 600 : 400} 12px ${PLOT_FONT}`;
  return canvas.measureText(text).width + 2;
}

/** The width of a name in px; another function once the font is there, so that names are placed again */
export function useNameWidth() {
  const [measure, setMeasure] = useState(
    () => (text: string, strong: boolean) => nameWidth(text, strong),
  );
  useEffect(() => {
    if (document.fonts.status === "loaded") return;
    let live = true;
    void document.fonts.ready.then(() => {
      if (live) setMeasure(() => (text: string, strong: boolean) => nameWidth(text, strong));
    });
    return () => {
      live = false;
    };
  }, []);
  return measure;
}

/** An axis in the plot's fractions, with its labels at `ticks` */
function fractionAxis(ticks: readonly Tick[]) {
  const at = ticks.map((tick) => tick.at);
  return {
    type: "value" as const,
    min: 0,
    max: 1,
    axisTick: { show: false, customValues: at },
    axisLabel: {
      customValues: at,
      hideOverlap: true,
      fontFamily: PLOT_FONT,
      formatter: (value: number) =>
        ticks.reduce((a, b) => (Math.abs(b.at - value) < Math.abs(a.at - value) ? b : a)).text,
    },
  };
}

/**
 * One mark for each row, and the ways to it: the pointer and the arrows light
 * one, a press opens it, a drag or Shift with the arrows narrows to several.
 * ECharts draws the marks; names, the box and the lit mark lie over it, since
 * a canvas has no focus and its labels keep off nothing but each other.
 */
export function MarkPlot({
  subject,
  title,
  yTitle,
  xTitle,
  logs = [],
  marks,
  xTicks,
  yTicks,
  lines,
  wishes,
  rules = NO_RULES,
  curves = NO_CURVES,
  curvesLabel,
  arms,
  rest = null,
  reference,
  keys = [],
  ends,
  count,
  hasWorld = false,
  pick,
  open,
  legend,
  children,
  side,
}: {
  subject: SubjectKind;
  /** What it shows, for a reader who does not see it */
  title: string;
  yTitle: string;
  xTitle?: string;
  /** The measures on a log scale, for a reader who does not see the ticks */
  logs?: readonly string[];
  /** From the back to the front */
  marks: readonly PlotMark[];
  xTicks: readonly Tick[];
  yTicks: readonly Tick[];
  /** A strip has this many lines, and names keep to theirs. */
  lines?: number;
  /** The marks to name while there is room, in this order; the first three come before the rest. */
  wishes: readonly PlotMark[];
  /** The heights of lines across, over which no name can be read */
  rules?: readonly number[];
  curves?: readonly { text: string; points: [number, number][] }[];
  curvesLabel?: string;
  /** Lines from the lit mark, or from that of the row `rest` without one */
  arms?: ((row: number) => Arm[]) | null;
  rest?: number | null;
  /**
   * A dashed line across, at this height. The legend names it, since its words over the plot
   * would cover marks. Its figure is printed with the page's totals.
   */
  reference?: { at: number; label: string; text: string };
  keys?: readonly Key[];
  /**
   * In place of `xTitle`: what lies at the left and at the right end of the axis. A press on one
   * leaves its marks. Such a plot is the key to its tables, and on a phone it stands over them.
   */
  ends?: readonly [left: Key, right: Key];
  /** How many marks there are of how many */
  count: Count;
  /**
   * The pale marks are the world behind those that the reader chose. No drag takes them, each
   * other mark has a name, and on a phone the plot stands over its table.
   */
  hasWorld?: boolean;
  /** What a drag takes; its area is the one that its rounded limits make. */
  pick: (area: Area) => Narrowed;
  open?: (row: number) => void;
  /** After the keys, at the right over the plot */
  legend?: ReactNode;
  /** Over the plot and under the names, such as medians */
  children?: ReactNode;
  /** At the left of the plot, in place of the axis's values */
  side?: ReactNode;
}) {
  const root = useRef<HTMLElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const place = usePlace(field);
  const measure = useNameWidth();
  const chrome = useChartChrome();
  const narrowed = useNarrowed(subject);
  const litRow = useLitRow(subject);
  // A row can have two blocks, and the keys go on from the one that they came to.
  const [last, setLast] = useState<PlotMark | null>(null);
  const lit =
    last?.row === litRow && marks.includes(last) ? last : marks.find((mark) => mark.row === litRow);
  // What a drag or Shift with the arrows has so far. The table and the map wait for its end.
  const [growing, setGrowing] = useState<Narrowed | null>(null);
  const [byTouch, setByTouch] = useState(false);
  // Where the pointer went down, until it is let go or Esc gives the drag up
  const down = useRef<({ x: number; y: number; type: string } & Modifiers) | null>(null);

  const add = useAdd();
  const selection = useEu5SelectionState();
  const press = (event: Modifiers, row: number) =>
    (isAdding(event) && add({ kind: subject, row })) || open?.(row);
  const shown = growing ?? narrowed;
  // Beside pale marks the others are dark, to be told apart at this size.
  const hasPale = marks.some(({ look }) => look === "pale");
  // Without a world behind it, a selection has nobody to add.
  const isWhole = !selection || selection.isEmpty || selection.preset === "players";
  const adding = hasWorld ? "add" : isWhole && subject === "country" ? "compare" : null;
  const canAdd = adding === "compare" || (adding === "add" && lit?.look === "pale");
  const dark = marks.filter(({ look }) => look !== "pale").length;
  const isFew = dark <= FEW;
  const area = shown?.area;
  const outward = curves.some(({ points }) => (points.at(-1)?.[0] ?? 0) > 0.985);
  const marginRight = outward ? 36 : 0;

  const light = (mark: PlotMark | null) => {
    setLast(mark);
    setActions.light(mark && { kind: subject, row: mark.row });
  };
  const narrow = (next: Narrowed | null) => {
    setGrowing(null);
    // The line under the plot says what is left, and not the mark that the keys went to.
    light(null);
    if (next) setActions.narrow(next, root.current);
    else setActions.clear();
  };
  const placeOf = (event: React.PointerEvent) => {
    const box = field.current?.getBoundingClientRect();
    if (!box) return { x: 0, y: 0 };
    return {
      x: inPlot((event.clientX - box.left) / box.width),
      y: inPlot(1 - (event.clientY - box.top) / box.height),
    };
  };
  const markUnder = (at: { x: number; y: number }, pointer: string) =>
    place && markAt(marks, at, place, REACH[pointer as keyof typeof REACH] ?? REACH.mouse);

  /** What a drag has at this offset, or null once Esc gave it up */
  const pickTo = ({ dx, dy }: { dx: number; dy: number }) => {
    const from = down.current;
    if (!from || !place) return null;
    const { x, y } = from;
    return pick(
      areaOf(from, { x: inPlot(x + dx / place.width), y: inPlot(y - dy / place.height) }),
    );
  };
  const drag = usePointerDrag({
    slip: SLIP,
    onMove: (offset) => {
      const next = pickTo(offset);
      if (!next) return;
      light(null);
      setGrowing(next);
    },
    onEnd: (offset) => {
      const last = pickTo(offset);
      down.current = null;
      if (last) narrow(last);
    },
    onCancel: () => {
      down.current = null;
      setGrowing(null);
    },
    onPress: () => {
      const at = down.current;
      down.current = null;
      if (!at) return;
      const mark = markUnder(at, at.type);
      setByTouch(at.type === "touch");
      if (at.type === "touch") light(mark);
      else if (mark) press(at, mark.row);
      if (!mark) narrow(null);
    },
  });

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape" && growing) {
      // The first Esc drops the box, and only that.
      event.stopPropagation();
      down.current = null;
      setGrowing(null);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (growing) narrow(growing);
      else if (lit) press(event, lit.row);
      return;
    }
    if (!place || marks.length === 0) return;
    const isIn = ({ row }: PlotMark) => !narrowed || narrowed.rows.has(row);
    const run = shown?.keys;
    const end = run && marks.find(({ row }) => row === run.to);
    const from =
      lit ??
      end ??
      marks.find((mark) => mark.own && isIn(mark)) ??
      wishes.find(isIn) ??
      marks.findLast(isIn) ??
      marks[marks.length - 1];
    const to = markByKey(marks, from, event.key, place);
    if (!to) return;
    event.preventDefault();
    setByTouch(false);
    // Without a light, an arrow alone shows where it starts.
    light(lit || event.shiftKey ? to : from);
    if (!event.shiftKey) setGrowing(null);
    else if (to !== from) {
      const first = (from === end && marks.find(({ row }) => row === run?.from)) || from;
      // A box through the centers of its marks would leave them on its edge.
      const { x, y } = areaOf(first, to);
      const pad = 0.006;
      setGrowing({
        ...pick({ x: [x[0] - pad, x[1] + pad], y: [y[0] - pad, y[1] + pad] }),
        keys: { from: first.row, to: to.row },
      });
    }
  };

  // As with the pointer, letting go ends the drag.
  const onKeyUp = (event: React.KeyboardEvent) => {
    if (event.key === "Shift" && growing?.keys) narrow(growing);
  };

  const option = useMemo((): EChartsOption | null => {
    if (!place) return null;
    const { left, right, height } = place;
    const away = shown?.rows;
    const xAxis = fractionAxis(xTicks);
    const blocks = marks.filter(({ block }) => block);
    const base = TOP + (1 - (reference?.at ?? 0)) * height;
    const [first, last] = [xTicks[0]?.at, xTicks.at(-1)?.at];
    return {
      animation: false,
      grid: { left, right: right + EDGE, top: TOP, bottom: BOTTOM, outerBoundsMode: "none" },
      xAxis: {
        ...xAxis,
        axisLine: { show: true, lineStyle: { color: chrome.ink.muted } },
        axisLabel: {
          ...xAxis.axisLabel,
          // A label at an end of the plot stays under it.
          alignMinLabel: first !== undefined && first < 0.02 ? "left" : undefined,
          alignMaxLabel: last !== undefined && last > 0.98 ? "right" : undefined,
        },
      },
      yAxis: {
        ...fractionAxis(yTicks),
        axisLine: { show: true, lineStyle: { color: chrome.ink.muted } },
      },
      series: [
        ...curves.map(({ points }) => ({
          type: "line" as const,
          data: points,
          silent: true,
          showSymbol: false,
          lineStyle: { color: chrome.ink.muted, width: 1.2, type: [1.5, 3] },
        })),
        {
          type: "scatter" as const,
          silent: true,
          data: marks.flatMap((mark) => {
            const { row, look, own, past, block } = mark;
            if (block) return [];
            const isIn = away?.has(row) ?? false;
            // A drag over the reader's countries leaves the world behind them as it is.
            const out = away !== undefined && !isIn && !(hasWorld && look === "pale");
            const color = own
              ? chrome.ink.selection
              : isIn || (hasPale && look !== "pale")
                ? chrome.ink.tick
                : chrome.mark;
            return {
              value: [mark.x, 1 - pxOf(mark, place).y / height],
              symbol: past ? "triangle" : "circle",
              symbolRotate: past === "down" ? 180 : 0,
              symbolSize: own ? 10 : look === "pale" ? 5 : hasPale || past ? 8 : 7,
              itemStyle: {
                color: look === "ring" ? chrome.ink.surface : color,
                borderColor: look === "ring" ? (own ? color : chrome.ink.tick) : chrome.ink.surface,
                borderWidth: look === "ring" ? (own ? 3 : 1.4) : own ? 1.5 : 0.5,
                opacity:
                  (look === "pale" ? 0.45 : own || isIn || hasWorld ? 1 : 0.9) *
                  (out ? (own ? 0.6 : 0.3) : 1),
              },
            };
          }),
        },
        {
          type: "custom" as const,
          silent: true,
          clip: false,
          data: blocks.map((_, i) => [0, 0, i]),
          renderItem: (_, api) => {
            const { row, look, own, block, y } = blocks[Number(api.value(2))];
            if (!block) return null;
            const [from, to] = [block.from, block.to].map((at) => left + at * place.width);
            const top = TOP + (1 - y) * height;
            const edge = [
              [from, top],
              [to, top],
            ];
            const isOut = away !== undefined && !away.has(row);
            const opacity = isOut ? 0.2 : look === "pale" ? 0.4 : 1;
            const ownWide = Math.max(OWN_BAR, to - from);
            return {
              type: "group",
              children: [
                {
                  type: "rect",
                  shape: { x: from, y: top, width: to - from, height: base - top },
                  style: { fill: block.color, opacity },
                },
                {
                  type: "polyline",
                  // The sides of slivers would hide their color.
                  shape: { points: to - from < 4 ? edge : [[from, base], ...edge, [to, base]] },
                  style: { fill: "none", stroke: chrome.ink.tick, lineWidth: 0.6, opacity },
                },
                // The own block keeps its color, and has a bar at its foot.
                ...(own
                  ? [
                      {
                        type: "rect" as const,
                        shape: {
                          x: (from + to - ownWide) / 2,
                          y: base,
                          width: ownWide,
                          height: top < base ? OWN_BAR : -OWN_BAR,
                        },
                        style: { fill: chrome.ink.selection, opacity: isOut ? 0.6 : 1 },
                      },
                    ]
                  : []),
              ],
            };
          },
        },
      ],
    };
  }, [place, marks, hasPale, hasWorld, xTicks, yTicks, curves, reference?.at, chrome, shown]);

  const resting = useMemo(() => {
    const mark = marks.find(({ row }) => row === rest);
    return mark && arms && place ? layArms(mark, arms(mark.row), place, measure) : [];
  }, [marks, rest, arms, place, measure]);
  const base = reference?.at ?? 0;
  const placed = useMemo(() => {
    if (!place) return null;
    const { width, height } = place;
    const px = (at: Pick<Mark, "x" | "y" | "shift">) => pxOf(at, place);
    const right = width + place.right;
    const taken = [
      ...rules.map((at): Box => [0, (1 - at) * height, width, (1 - at) * height + 1]),
      ...curves.flatMap(({ text, points }): Box[] => {
        const end = points.at(-1);
        if (!end) return [];
        const { x, y } = px({ x: end[0], y: end[1] });
        const wide = measure(text, false);
        return outward && end[0] > 0.985
          ? [[x + 3, y - 7, x + 7 + wide, y + 7]]
          : [[x - wide / 2 - 3, y + 2, x + wide / 2 + 3, y + 16]];
      }),
      ...resting.flatMap(({ box, line }) => [box, line]),
    ];
    const solid = marks.flatMap(({ block, y }): Box[] => {
      if (!block) return [];
      const ends = [y, base].map((at) => (1 - at) * height);
      return [[block.from * width, Math.min(...ends), block.to * width, Math.max(...ends)]];
    });
    const behind = [
      ...marks.filter(({ look }) => look === "pale"),
      ...curves.flatMap(({ points }) => points.map(([x, y]) => ({ x, y }))),
    ].map(px);
    /** The names of `asked` and of the own mark, which are all of `among` */
    const nameAll = (asked: readonly PlotMark[], among: readonly PlotMark[], box?: Area) => {
      const own = among.filter((mark) => mark.own);
      const all = [...own, ...asked];
      // The first mark of each row
      const once = all.filter((mark, i) => all.findIndex(({ row }) => row === mark.row) === i);
      return placeNames({
        wishes: once.map((mark, i): NameWish => ({
          ...px(mark),
          row: mark.row,
          name: mark.name,
          strong: mark.own,
          // More long hairlines would cross the marks of a crowd.
          first: i - own.length < 3 || isFew,
        })),
        marks: among.filter((mark) => mark.look !== "pale").map(px),
        // Names may pass an end of the plot, but not the edge of a box, which would cross them.
        plot: box
          ? [
              box.x[0] * width + INSET,
              (1 - box.y[1]) * height + INSET,
              box.x[1] * width - INSET,
              (1 - box.y[0]) * height - INSET,
            ]
          : [0, -5, right, height + 5],
        width: measure,
        level: lines !== undefined,
        taken,
        solid,
        behind,
      });
    };
    return { nameAll, atRest: nameAll(wishes, marks) };
  }, [place, marks, wishes, rules, curves, base, lines, outward, measure, isFew, resting]);

  const names = useMemo(() => {
    if (!placed) return [];
    const { nameAll, atRest } = placed;
    if (!narrowed) return atRest;
    const { rows, area } = narrowed;
    const before = new Set(atRest.map(({ row }) => row));
    const asked = wishes.filter((mark) => rows.has(mark.row));
    const set = marks.filter((mark) => rows.has(mark.row));
    return nameAll(
      [
        // Those with a name at rest come first.
        ...asked.filter((mark) => before.has(mark.row)),
        ...asked,
        ...(rows.size <= 12 && lines === undefined ? set : []),
      ],
      set,
      // The names of blocks stand over and under them, where a run of them has no room.
      set.some(({ block }) => block) ? undefined : area,
    );
  }, [placed, marks, wishes, narrowed, lines]);

  const unnamed = useMemo(() => {
    if (!hasWorld || !placed) return "";
    const named = new Set(placed.atRest.map(({ row }) => row));
    const left = marks.filter(({ row, look }) => look !== "pale" && !named.has(row));
    if (left.length === 0) return "";
    const names = left.map(({ name }) => name).join(", ");
    return `No room to name ${left.length > 3 ? left.length : names}${count.line && " \u00b7 "}`;
  }, [hasWorld, placed, marks, count.line]);

  const shownArms = growing
    ? []
    : lit && arms && place
      ? layArms(lit, arms(lit.row), place, measure)
      : resting;
  const isClear =
    ([left, top, right, bottom]: Box) =>
    ({ name, x, y, strong }: (typeof names)[number]) =>
      x > right || y > bottom || y + NAME_HEIGHT < top || x + measure(name, strong) < left;
  const besideArms = names.filter((name) => shownArms.every(({ box }) => isClear(box)(name)));
  // A lit mark whose name stands already gets no second one, unless its arms could cross it.
  const hasArms = lit !== undefined && shownArms.length > 0;
  const named =
    lit && !growing && !hasArms && besideArms.some(({ row }) => row === lit.row)
      ? lit.row
      : undefined;

  // The name of a lit mark covers others in a crowd, which would show at its edges.
  // It keeps off what stands past the end of the plot, such as the values of the curves.
  const litName =
    lit && !growing && place && named === undefined
      ? litNameOf(lit, marginRight ? { ...place, right: 0 } : place, hasArms)
      : null;
  const readable = litName
    ? besideArms
        .filter(({ row }) => row !== lit?.row)
        .filter(isClear([litName.left, litName.top, litName.right, litName.bottom]))
    : besideArms;

  const keyOf = ({ label, mark, rows, text }: Key) => (
    <button
      key={label}
      type="button"
      aria-pressed={narrowed?.text === text}
      onClick={() => narrow(narrowed?.text === text ? null : { rows, text })}
      className={cx(
        "relative inline-flex items-center gap-[5px] whitespace-nowrap hover:bg-hover hover:text-ink aria-pressed:font-semibold aria-pressed:text-ink",
        "after:absolute after:inset-x-0 after:-inset-y-2 pointer-coarse:after:-inset-y-3.5",
        focusRing,
      )}
    >
      {!ends && (
        <span
          aria-hidden
          className={cx(
            "rounded-full",
            mark === "ring"
              ? "size-[7px] border-[1.5px] border-ink"
              : cx("size-[7px]", hasPale ? "bg-ink-2" : "bg-mark"),
          )}
        />
      )}
      {label}
    </button>
  );

  return (
    <section
      ref={root}
      data-chart={hasWorld || ends ? "leads" : ""}
      className="min-w-0 text-[12px] leading-4 text-ink-2"
    >
      <h2 className="sr-only">{title}</h2>
      <div className={cx("mb-1 flex min-h-5 items-center justify-between gap-3", besideTable)}>
        <span>{yTitle}</span>
        <span className="flex flex-wrap justify-end gap-x-3.5">
          {keys.map(keyOf)}
          {curves.length > 0 && (
            <span className="whitespace-nowrap">
              <span
                aria-hidden
                className="mr-[5px] inline-block w-3.5 border-t-[1.5px] border-dotted border-edge align-[3px]"
              />
              {curvesLabel}
            </span>
          )}
          {reference && (
            <span className="whitespace-nowrap">
              <span
                aria-hidden
                className="mr-[5px] inline-block w-3.5 border-t border-dashed border-ink align-[3px]"
              />
              {reference.label} <span className="sr-only">{reference.text}</span>
            </span>
          )}
          {legend}
        </span>
      </div>
      <div className="relative" style={{ paddingTop: TOP, paddingBottom: BOTTOM }}>
        {option && (
          <EChart option={option} className="absolute inset-y-0 -right-3 left-0" style={{}} />
        )}
        {side}
        <div
          ref={field}
          // The arrows are the chart's own, so a screen reader hands them over.
          role="application"
          data-keys
          aria-roledescription="chart"
          aria-description={count.full}
          aria-label={`${[title, ...logs.map((log) => `${log} on a log scale`)].join(", ")}. Arrow keys go from mark to mark, Shift and arrow keys narrow, Enter opens${subject === "country" ? ", Shift and Enter add to the selection" : ""}.`}
          tabIndex={0}
          className={cx(
            "group/field relative cursor-crosshair touch-pan-y select-none",
            lines === undefined
              ? cx("ml-[48px] @min-[920px]/inset:h-[340px]", isFew ? "h-[260px]" : "h-[200px]")
              : "ml-(--gut)",
            open && lit && !growing && "cursor-pointer",
            focusRing,
          )}
          style={{
            marginRight,
            height: lines === undefined ? undefined : `calc(${lines} * var(--line))`,
          }}
          {...drag}
          onPointerDown={(event) => {
            if (event.button !== 0 || (event.target as Element).closest("button")) return;
            const { pointerType: type, shiftKey, ctrlKey, metaKey } = event;
            down.current = { ...placeOf(event), type, shiftKey, ctrlKey, metaKey };
            drag.onPointerDown(event);
          }}
          onPointerMove={(event) => {
            drag.onPointerMove(event);
            if (down.current || event.pointerType === "touch") return;
            setByTouch(false);
            light(markUnder(placeOf(event), event.pointerType));
          }}
          onPointerLeave={(event) => {
            if (event.pointerType !== "touch" && !down.current) light(null);
          }}
          // On a Mac, Ctrl with a press asks for the menu too.
          onContextMenu={(event) => event.ctrlKey && event.preventDefault()}
          onKeyDown={onKeyDown}
          onKeyUp={onKeyUp}
          onBlur={(event) => {
            setGrowing(null);
            // A finger's press of the name in the line below comes from here.
            if (!root.current?.contains(event.relatedTarget)) light(null);
          }}
        >
          {children}
          {reference && reference.at > 0 && reference.at < 1 && (
            <span
              aria-hidden
              className="pointer-events-none absolute inset-x-0 border-t border-dashed border-ink"
              style={{ top: `${(1 - reference.at) * 100}%` }}
            />
          )}
          {curves.map(({ text, points }) => {
            const end = points.at(-1);
            if (!end) return null;
            const [x, y] = end;
            return (
              <span
                key={text}
                aria-hidden
                className={cx(
                  axisText,
                  "pointer-events-none absolute bg-paper-2 px-0.5 whitespace-nowrap",
                )}
                style={{
                  left: `${x * 100}%`,
                  top: `${(1 - y) * 100}%`,
                  transform: x > 0.985 ? "translate(3px, -50%)" : "translate(-50%, 2px)",
                }}
              >
                {text}
              </span>
            );
          })}
          {area && (
            <span
              aria-hidden
              className="pointer-events-none absolute border border-ink-2 bg-hover"
              style={{
                left: `${area.x[0] * 100}%`,
                width: `${(area.x[1] - area.x[0]) * 100}%`,
                bottom: `${area.y[0] * 100}%`,
                height: `${(area.y[1] - area.y[0]) * 100}%`,
              }}
            />
          )}
          <span aria-hidden className="pointer-events-none absolute inset-0">
            <svg className="absolute size-full overflow-visible">
              {shownArms.map(({ from, to, isWhole, text, strong }) => (
                <g key={text} stroke={strong ? "var(--ink)" : "var(--ink-2)"} fill="var(--paper-2)">
                  <line x1={from.x} y1={from.y} x2={to.x} y2={to.y} strokeDasharray="4 3" />
                  {isWhole && <circle cx={to.x} cy={to.y} r={3} />}
                </g>
              ))}
              {readable.map(
                ({ row, lead }) =>
                  lead && (
                    <line
                      key={row}
                      x1={lead[0].x}
                      y1={lead[0].y}
                      x2={lead[1].x}
                      y2={lead[1].y}
                      stroke="var(--ink-2)"
                    />
                  ),
              )}
            </svg>
            {shownArms.map(({ box: [left, top], text, strong }) => (
              <span
                key={text}
                className={cx(
                  axisText,
                  "absolute whitespace-nowrap [-webkit-text-stroke:3px_var(--paper-2)] [paint-order:stroke_fill]",
                  strong ? "font-semibold text-ink" : "text-ink-2",
                )}
                style={{ left, top }}
              >
                {text}
              </span>
            ))}
            {readable.map(({ row, name, x, y, strong }) => (
              <span
                key={row}
                className={cx(
                  axisText,
                  // The edge keeps the letters clear of marks and lines, and hides less than a box.
                  "absolute whitespace-nowrap text-ink [-webkit-text-stroke:3px_var(--paper-2)] [paint-order:stroke_fill]",
                  (strong || row === named) && "font-semibold",
                )}
                style={{ left: x, top: y }}
              >
                {name}
              </span>
            ))}
            {lit &&
              !growing &&
              marks.map(
                ({ row, block, y }, i) =>
                  row === lit.row &&
                  block && (
                    <span
                      key={i}
                      className="absolute min-h-px min-w-px outline-[2px] outline-offset-1 outline-ink"
                      style={{
                        left: `${block.from * 100}%`,
                        width: `${(block.to - block.from) * 100}%`,
                        top: `${(1 - Math.max(y, base)) * 100}%`,
                        height: `${Math.abs(y - base) * 100}%`,
                      }}
                    />
                  ),
              )}
            {lit && !growing && place && <LitMark mark={lit} place={place} name={litName} />}
          </span>
        </div>
      </div>
      {ends && (
        <div className="mb-1 ml-[48px] flex justify-between pointer-coarse:mb-3">
          {ends.map((end) =>
            end.rows.size > 0 ? keyOf(end) : <span key={end.label}>{end.label}</span>,
          )}
        </div>
      )}
      <div
        className="flex flex-row-reverse gap-x-3.5 @max-[420px]/panel:block"
        style={{ marginRight }}
      >
        {xTitle && <div className="shrink-0 text-right @max-[420px]/panel:mb-2">{xTitle}</div>}
        <ReadLine
          lit={growing ? undefined : lit}
          shown={shown}
          count={`${unnamed}${count.line}`}
          hint={`Drag to filter${adding ? `, Shift+click to ${adding}` : ""}`}
          adding={canAdd ? adding : null}
          onAdd={byTouch && lit && canAdd ? () => add({ kind: subject, row: lit.row }) : undefined}
          onOpen={byTouch && lit && open ? () => open(lit.row) : undefined}
          onClear={narrowed && !growing ? () => narrow(null) : undefined}
        />
      </div>
    </section>
  );
}

type Field = { width: number; height: number; right: number };

/** A line from a mark to where its row can go, in fractions of the plot, with its words at the end */
export interface Arm {
  x: number;
  y: number;
  text: string;
  strong: boolean;
}

/** The arms of a mark in px. The words of one that rises stand over its end, and of the others under it. */
function layArms(
  mark: PlotMark,
  arms: readonly Arm[],
  place: Field,
  measure: (text: string, strong: boolean) => number,
) {
  const from = pxOf(mark, place);
  return arms.map(({ x, y, text, strong }) => {
    const until = (at: number, start: number) => (at > 1 ? (1 - start) / (at - start) : 1);
    // One that leaves the plot ends at its edge, without the mark of an end.
    const part = Math.min(until(x, mark.x), until(y, mark.y));
    const to = pxOf({ x: mark.x + (x - mark.x) * part, y: mark.y + (y - mark.y) * part }, place);
    const isRise = to.x - from.x < 1;
    const width = measure(text, strong);
    const left = Math.min(
      isRise ? to.x - 4 : Math.max(from.x + 8, to.x - width),
      place.width + place.right - width,
    );
    const top = isRise
      ? Math.max(-6, to.y - NAME_HEIGHT - 5)
      : Math.min(Math.max(from.y, to.y) + 6, place.height - NAME_HEIGHT);
    const box: Box = [Math.max(0, left), top, Math.max(0, left) + width, top + NAME_HEIGHT];
    // It starts beside the mark, whose name can touch it there.
    const line: Box = isRise
      ? [to.x - 2, to.y, to.x + 2, from.y - 8]
      : [from.x + 8, Math.min(from.y, to.y) - 2, to.x, Math.max(from.y, to.y) + 2];
    return { from, to, isWhole: part === 1, text, strong, box, line };
  });
}

const NAME_HEIGHT = 14;

/** The box of the name beside a lit mark, in px: at its left where arms or the plot's end take the right */
function litNameOf(mark: PlotMark, place: Field, hasArms: boolean) {
  const { x, y } = pxOf(mark, place);
  const width = nameWidth(mark.name, true) + 4;
  const isLeft = x + 8 + width > place.width + place.right || (hasArms && x > width + 8);
  const left = isLeft ? x - 8 - width : x + 8;
  const top = y - NAME_HEIGHT / 2;
  return { left, top, right: left + width, bottom: top + NAME_HEIGHT };
}

function LitMark({
  mark,
  place,
  name,
}: {
  mark: PlotMark;
  /** Null where its name stands already */
  name: ReturnType<typeof litNameOf> | null;
  place: Field;
}) {
  const { x, y } = pxOf(mark, place);
  return (
    <>
      {!mark.block && (
        <span
          className="absolute size-[7px] -translate-1/2 rounded-full bg-ink shadow-[0_0_0_1.5px_var(--paper-2),0_0_0_3px_var(--ink)]"
          style={{ left: x, top: y }}
        />
      )}
      {name && (
        <span
          className={cx(
            axisText,
            "absolute bg-paper-2 px-0.5 font-semibold whitespace-nowrap text-ink",
          )}
          style={{ left: name.left, top: name.top }}
        >
          {mark.name}
        </span>
      )}
    </>
  );
}

/** Beside a table, what stands over a chart is level with the head of the table. */
export const besideTable = "@min-[920px]/inset:mb-0 @min-[920px]/inset:min-h-8";

/**
 * The line of a chart: the lit row, else what a drag left, else how many of all
 * it has. It is there also when empty, and a second line goes into the room
 * before the next part, so that nothing under it moves. How to narrow stands
 * there while the reader is at the chart, and for a finger always.
 */
export function ReadLine({
  lit,
  shown,
  count,
  hint,
  adding = null,
  onOpen,
  onAdd,
  onClear,
}: {
  lit?: { name: string; figures: string };
  shown: Pick<Narrowed, "rows" | "text"> | null;
  count: ReactNode;
  /** For a mouse: "Drag to filter"; empty where nothing narrows */
  hint: string;
  /** What Shift with a press does to the lit country */
  adding?: "add" | "compare" | null;
  /** For a finger, whose tap only lights: the name opens. */
  onOpen?: () => void;
  /** For a finger, which has no Shift: adds the lit country to the selection. */
  onAdd?: () => void;
  onClear?: () => void;
}) {
  const clear = (event: React.SyntheticEvent) => {
    // The button goes, so the focus stays with the chart.
    const chart = event.currentTarget.closest("[data-chart]");
    onClear?.();
    chart?.querySelector<HTMLElement>("[data-keys]")?.focus({ preventScroll: true });
  };
  return (
    <div className="flex min-h-4 min-w-0 flex-1 items-start justify-between gap-3">
      <span role="status" className="-mb-4 min-w-0 text-pretty">
        {lit ? (
          <span className="text-ink">
            {onOpen ? (
              <button
                type="button"
                onClick={onOpen}
                className={cx(
                  "relative font-semibold after:absolute after:inset-x-0 after:-inset-y-3.5",
                  nameLine,
                  focusRing,
                )}
              >
                {lit.name}
              </button>
            ) : (
              <b className="font-semibold">{lit.name}</b>
            )}{" "}
            <span className="font-game-num tabular-nums">{lit.figures}</span>
          </span>
        ) : shown ? (
          <>
            <b className="font-semibold text-ink">{formatInt(shown.rows.size)}</b> {shown.text}
          </>
        ) : (
          count
        )}
      </span>
      {onClear ? (
        <button
          type="button"
          onClick={clear}
          // Chromium drops the click of a tap that soon follows a drag. The click of any
          // other tap would press what comes under the finger as the button goes.
          onTouchEnd={(event) => {
            if (!event.cancelable) return;
            event.preventDefault();
            clear(event);
          }}
          className={cx(
            "-my-2 inline-flex h-8 shrink-0 items-center gap-1.5 text-[13px] hover:text-ink pointer-coarse:-my-3.5 pointer-coarse:h-11",
            focusRing,
          )}
        >
          <Cross />
          Clear
        </button>
      ) : onAdd ? (
        <button
          type="button"
          onClick={onAdd}
          className={cx("-my-3.5 h-11 shrink-0 text-[13px] text-ink", nameLine, focusRing)}
        >
          {adding === "add" ? "Add" : "Compare"}
        </button>
      ) : lit ? (
        adding && (
          <span aria-hidden className="shrink-0 whitespace-nowrap pointer-coarse:hidden">
            Shift+click to {adding}
          </span>
        )
      ) : hint === "" || shown ? null : (
        <span aria-hidden className="shrink-0 whitespace-nowrap">
          <span className="hidden in-[[data-chart]:hover]:inline pointer-coarse:hidden">
            {hint}
          </span>
          <span className="hidden in-[[data-chart]:not(:hover):has([data-keys]:focus-visible)]:inline pointer-coarse:hidden">
            Shift and arrows to filter
          </span>
          <span className="hidden pointer-coarse:inline">Drag sideways to filter</span>
        </span>
      )}
    </div>
  );
}
