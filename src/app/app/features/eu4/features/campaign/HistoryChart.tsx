import {
  Suspense,
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useEu4SaveKey } from "@/features/eu4/store";
import { countryWarsQuery } from "./queries";
import type * as echarts from "echarts/core";
import { EChart } from "@/components/viz/EChart";
import { isDarkMode } from "@/lib/dark";
import { placeRows, saveLabels, valueScale } from "./history";
import type { ValueScale } from "./history";
import { historyOption, lineSeriesIds, nearestColumn, palettes, plotMap } from "./historyOption";
import type { ChartLine, Comparison, Palette, PlotMap } from "./historyOption";
import { Hover, Marks, PendingMark, ROW, TOP } from "./HistoryOverlay";
import { byStatus } from "./HistoryOverlay";
import type { PendingSave } from "./HistoryOverlay";
import {
  HEAD_HEIGHT,
  SPLIT_WIDTH,
  Standings,
  secondLine,
  sinceWidthFor,
  tableColumns,
} from "./Standings";
import type { StandingHeads, StandingRow, StandingsLayout } from "./Standings";
import { timeTicks } from "./timeTicks";
import { LANE_GAP, WarLane, laneRoomFor } from "./WarLane";
import { laneBars } from "./wars";
import type { LaneWar } from "./wars";

const AXIS = 34;
const MARKS = 14;
const SLIDER = 22;
/** Rows that would move further than this from their values stand as a list. */
const MOST_PUSH = 40;
/** Above this many rows, the standings scroll. */
const MOST_PLACED = 20;
/** With more saves than this, the zoom strip shows at rest. */
const STRIP_SAVES = 40;
/** The least plot that a chart filling its parent keeps. */
const FILL_LEAST = 48;

export type HistoryChartProps = {
  days: readonly number[];
  /** The first day of the watched session, shaded to the last save. */
  session?: number | null;
  /** Every line, in a fixed order. */
  lines: readonly ChartLine[];
  /** The standings at the selected time, then the countries without a figure then. */
  rows: readonly StandingRow[];
  /** Each standing row's value, for its place beside the plot; null for a row without a figure. */
  values: readonly (number | null)[];
  world: boolean;
  selected: number;
  open: number;
  /** The days in view, or null for all. */
  view: [number, number] | null;
  /** Fit the scale to what is in view. */
  fitted: boolean;
  sparse: boolean;
  long: (gap: number) => boolean;
  /** The followed country, if any. */
  subject: string | null;
  /** The country under the pointer or keyboard focus. */
  pointed: string | null;
  /** The followed country against the pointed one, else the latest pin. */
  comparison: Comparison | null;
  format: (value: number) => string;
  fine: (value: number, digits: number) => string;
  tick: (value: number, step: number) => string;
  dateOf: (day: number) => string;
  /** The standings table's name. */
  label: string;
  /** The heads of a table of more than one value column. */
  heads?: StandingHeads | null;
  focusKey: string | null;
  /** The standings row with keyboard focus now. */
  focused?: string | null;
  onSelect: (column: number) => void;
  onPick: (key: string) => void;
  onPoint: (key: string | null) => void;
  /** The standings row with keyboard focus. */
  onFocusRow: (key: string | null) => void;
  onZoom: (view: [number, number] | null) => void;
  /** Every known save while some is not read, or not in the answers on screen. */
  pending?: readonly PendingSave[] | null;
  /** What stands in the plot of one save, where the next ones come. */
  next?: React.ReactNode;
  /** The days that the axis spans: every known save, read or not. */
  axis: readonly [number, number];
  /** The plot takes the height that the parent gives, as a chart beside a table does. */
  fill?: boolean;
  /**
   * The lane of the followed country's wars, with the open save's day where a
   * running war's bar stops; absent where the figure has no lane. No wars, or
   * no followed country, keep the lane's room empty, as does the lane until
   * the wars come.
   */
  lane?: {
    /** The followed country's tag in the open save, whose wars the lane shows. */
    tag: string | null;
    end: number;
    /** The line whose color the bars take. */
    key: string | null;
    /** The figure is of casualties, so a war's card adds its own. */
    casualties: boolean;
    onOpen: (war: LaneWar) => void;
  } | null;
};

const MemoStandings = memo(Standings);

/**
 * The history chart: the lines drawn by ECharts, and over them, from the
 * same plot mapping, the marks at the selected save, the leaders to the
 * standings, the gap sticks of a comparison and the hover. Pointing and
 * hovering never rebuild the option.
 */
export function HistoryChart(props: HistoryChartProps) {
  const { days, lines, rows, values, world, selected } = props;
  const wrapper = useRef<HTMLDivElement>(null);
  const fill = !!props.fill;
  const [size, setSize] = useState({ width: 800, room: 0, height: 0 });
  useLayoutEffect(() => {
    const element = wrapper.current;
    if (!element) return;
    // The plot grows into a tall drawer: the room below the chart's top.
    const measure = () => {
      const width = Math.floor(element.clientWidth);
      const room = Math.floor(window.innerHeight - element.getBoundingClientRect().top);
      // Only a filling chart follows its own height, which its parent sets.
      const height = fill ? Math.floor(element.clientHeight) : 0;
      setSize((x) =>
        x.width === width && x.room === room && x.height === height ? x : { width, room, height },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [fill]);
  const { width } = size;
  const dark = isDarkMode();
  const palette = palettes[dark ? "dark" : "light"];
  // The world total, which is no country, is drawn in the accent color.
  const drawn = useMemo(
    () =>
      lines.map((line) =>
        line.tags.some(Boolean) ? line : { ...line, colors: line.colors.map(() => palette.accent) },
      ),
    [lines, palette],
  );
  const { fitted, sparse, long, open, tick } = props;
  const narrow = width < 600;
  const n = days.length;
  const pending = props.pending;
  // The axis spans every known save; the option follows these two numbers only.
  const [first, last] = props.axis;
  const extent = useMemo((): [number, number] => [first, last], [first, last]);
  // Saves not read yet are drawn last, so a read save of a near date never hides one.
  const marks = useMemo(() => pending && byStatus(pending), [pending]);
  const from = props.view?.[0] ?? extent[0];
  // One save alone still has a span, as ECharts gives one to an axis whose bounds are equal.
  const to = Math.max(props.view?.[1] ?? extent[1], from + 1);

  const scroll = rows.length > MOST_PLACED;
  const many = lines.length > 12;
  // A table of several value columns: beside the plot, or under it when narrow.
  // The uses bars widen with an expanded sheet; the other columns keep their widths.
  const splitWidth = Math.min(220, SPLIT_WIDTH + Math.max(0, Math.round((width - 800) / 4)));
  // A head names its baseline, so the since column is as wide as its head.
  const sinceWidth = sinceWidthFor(props.heads?.since);
  // Under the chart, the color tick takes 8 px of the width.
  const fitIn = (room: number) =>
    world || !props.heads ? null : tableColumns(rows, room, splitWidth, sinceWidth);
  const beside = fitIn(narrow ? width - 8 : Number.POSITIVE_INFINITY);
  // A table of several value columns stands under the plot where beside it would leave the
  // plot less than half the chart.
  const crowded =
    !narrow && !!beside && (beside.since || beside.split) && width - beside.width - 90 < width / 2;
  const fit = crowded ? fitIn(width - 8) : beside;
  // A table that keeps one value column is a list with no head.
  const heads = fit && (fit.since || fit.split) ? props.heads! : null;
  const columns = heads ? fit : null;
  const under = !!heads && (narrow || crowded);
  // Under the plot, the uses bars take the width the other columns leave.
  const barWidth = under && fit?.split ? splitWidth + width - 8 - fit.width : splitWidth;
  // At the narrowest the standings give up width before they would cover the plot.
  const tableWidth =
    world || under
      ? 0
      : columns
        ? columns.width
        : narrow
          ? Math.min(170, Math.max(118, Math.round(width * 0.42)))
          : 226;
  const fan = world ? (narrow ? 76 : 104) : under ? 14 : narrow ? (width < 420 ? 14 : 26) : 44;
  const left = width < 420 ? 40 : 46;
  const plotWidth = Math.max(40, width - left - tableWidth - fan);
  const liveCount = rows.filter((row) => !row.gone).length;
  const zoomed = props.view !== null;
  const slider = n > STRIP_SAVES || zoomed;
  // The marks of the saves not read yet sit between the axis and its labels, then the lane.
  const markRoom = pending ? MARKS : 0;
  const lane = props.lane ?? null;
  // The lane grows a row for each war that runs at once, from three on, once the wars come.
  const [laneRows, setLaneRows] = useState(1);
  const laneRoom = lane ? laneRoomFor(laneRows) : 0;
  // 384 px (330 narrow), grown to at most 520 px where the drawer has the room.
  const base = narrow ? 330 : 384;
  const grown = Math.min(520, size.room - AXIS - (slider ? SLIDER : 0) - 96);
  const plotHeight = fill
    ? Math.max(FILL_LEAST, size.height - TOP - AXIS - markRoom - laneRoom - (slider ? SLIDER : 0))
    : world
      ? narrow
        ? 220
        : 280
      : // With the table under it, the plot keeps its usual height, so the table shows too.
        crowded
        ? base
        : Math.max(base, grown, many && !scroll ? ROW * liveCount - 20 : 0);

  const scale = useMemo((): ValueScale => {
    let min = Infinity;
    let max = -Infinity;
    for (const line of lines) {
      line.values.forEach((value, i) => {
        if (value === null) return;
        if (fitted && (days[i] < from || days[i] > to)) return;
        min = Math.min(min, value);
        max = Math.max(max, value);
      });
    }
    return valueScale(min, max, !world && !fitted);
  }, [lines, days, from, to, fitted, world]);
  const grid = useMemo(
    () => ({ left, top: TOP, width: plotWidth, height: plotHeight }),
    [left, plotWidth, plotHeight],
  );
  const map = useMemo(() => plotMap(grid, [from, to], scale), [grid, from, to, scale]);

  // While the strip is dragged, ECharts moves the plot at once; the overlay follows from here.
  const [drag, setDrag] = useState<{ key: string; view: [number, number] } | null>(null);
  const viewKey = `${from}:${to}`;
  const live = useMemo(
    () => (drag && drag.key === viewKey ? plotMap(grid, drag.view, scale) : map),
    [drag, viewKey, grid, scale, map],
  );

  // Rows stand beside their values when that takes little nudging, else as a tight list.
  const fx = map.x(days[selected]);
  const plotR = map.left + map.width;
  const far = plotR - fx > 60;
  const placement = useMemo((): { layout: StandingsLayout; centers: number[] } => {
    if (under) {
      // Under the chart, the table is a list in value order below its head.
      const tops = rows.map((_, i) => HEAD_HEIGHT + 4 + i * ROW);
      return {
        layout: {
          kind: "placed",
          head: 0,
          tops,
          heights: rows.map(() => ROW),
          tight: true,
          listed: false,
        },
        centers: [],
      };
    }
    if (world || scroll)
      return {
        // Whole rows only, so the followed row held at an edge covers no half row.
        layout: { kind: "flow", height: Math.floor((plotHeight + 24) / ROW) * ROW, rowHeight: ROW },
        centers: [],
      };
    const live = rows.filter((row) => !row.gone);
    const heightsFor = (tight: boolean) =>
      live.map(
        (row) =>
          (many || tight ? ROW : narrow ? 26 : 28) +
          (!tight && !many && !narrow && secondLine(row) ? 10 : 0),
      );
    const wants = live.map((row) => map.y(values[rows.indexOf(row)] ?? 0));
    const top = TOP - 12;
    const place = (heights: number[]) =>
      placeRows(
        wants.map((want, i) => ({ want, height: heights[i] })),
        top,
        Math.max(TOP + plotHeight + 12, top + heights.reduce((a, b) => a + b, 0)),
      );
    if (heads) {
      // A table stands in value order, evenly spaced, with row 1 level with its leader.
      const start = Math.max(-8, (wants[0] ?? TOP) - ROW / 2 - HEAD_HEIGHT);
      const tops = rows.map((row, i) =>
        row.gone
          ? start + HEAD_HEIGHT + live.length * ROW + 8 + (i - live.length) * 20
          : start + HEAD_HEIGHT + i * ROW,
      );
      const heights = rows.map((row) => (row.gone ? 20 : ROW));
      return {
        layout: {
          kind: "placed",
          head: start,
          tops,
          heights,
          tight: true,
          listed: false,
        },
        centers: live.map((_, i) => tops[i] + ROW / 2),
      };
    }
    let heights = heightsFor(false);
    let placed = place(heights);
    let tight = many;
    if (!many && placed.push > MOST_PUSH) {
      tight = true;
      heights = heightsFor(true);
      placed = place(heights);
    }
    const bottom = Math.max(top, ...placed.tops.map((t, i) => t + heights[i]));
    const goneTop = bottom + (rows.length > live.length ? 8 : 0);
    const tops = [...placed.tops];
    const allHeights = [...heights];
    rows.forEach((row, i) => {
      if (!row.gone) return;
      tops.push(goneTop + (i - live.length) * 20);
      allHeights.push(20);
    });
    return {
      // Tight rows that stand away from their values, or are seen from far off, are a list:
      // a bracket says so.
      layout: {
        kind: "placed",
        tops,
        heights: allHeights,
        tight,
        listed: tight && (far || placed.push > MOST_PUSH),
      },
      centers: placed.tops.map((t, i) => t + heights[i] / 2),
    };
  }, [rows, values, plotHeight, map, narrow, many, scroll, world, far, heads, under]);

  const xLabels = useMemo(() => {
    const inView = days.flatMap((day, i) => (day >= from && day <= to ? [i] : []));
    if (sparse || inView.length <= 12) {
      const xs = inView.map((i) => map.x(days[i]));
      const at = inView.indexOf(selected);
      const shown = inView.map((i) => days[i]);
      const { kept, label } = saveLabels(shown, xs, at >= 0 ? at : 0);
      return { kind: "saves" as const, columns: kept.map((k) => inView[k]), label };
    }
    const { ticks, label, room } = timeTicks(from, to);
    // Keep labels clear of each other at this width.
    const every = Math.max(1, Math.ceil((room * ticks.length) / plotWidth));
    return { kind: "ticks" as const, days: ticks.filter((_, i) => i % every === 0), label };
  }, [days, from, to, map, plotWidth, sparse, selected]);

  const font = useMemo(
    () =>
      typeof window === "undefined" ? "sans-serif" : getComputedStyle(document.body).fontFamily,
    [],
  );
  const chartHeight = TOP + plotHeight + AXIS + markRoom + laneRoom + (slider ? SLIDER : 0);
  const option = useMemo(
    () =>
      historyOption({
        days,
        lines: drawn,
        world,
        selected,
        open,
        map,
        slider,
        zoomed,
        sparse,
        long,
        xLabels,
        palette,
        dark,
        tick,
        font,
        height: chartHeight,
        extent,
        labelMargin: 10 + markRoom + laneRoom,
        session: props.session,
      }),
    [
      props.session,
      days,
      drawn,
      world,
      selected,
      open,
      map,
      slider,
      zoomed,
      sparse,
      long,
      xLabels,
      palette,
      dark,
      tick,
      font,
      chartHeight,
      extent,
      markRoom,
      laneRoom,
    ],
  );

  // The hovered save, chosen here from the pointer, and the list's scroll offset.
  const [hover, setHover] = useState<number | null>(null);
  const [scrollTop, setScrollTop] = useState(0);

  // The chart's events read the latest values without rebinding.
  const latest = useRef({ props, live, extent });
  useLayoutEffect(() => {
    latest.current = { props, live, extent };
  });
  const chartRef = useRef<echarts.ECharts | null>(null);
  // Pointing is a highlight: the pointed line and the followed one lit, the others blurred.
  const { pointed, subject } = props;
  const lit = useRef<string[]>([]);
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    // By id, so a rebuild that moves a line never lets down or lights another; only what
    // was lit is let down, as a downplay of every series costs a full repaint.
    if (lit.current.length) chart.dispatchAction({ type: "downplay", seriesId: lit.current });
    lit.current = [];
    if (!pointed || !lines.some((line) => line.key === pointed)) return;
    const keys = subject && subject !== pointed ? [pointed, subject] : [pointed];
    const next = keys.flatMap((key) => lineSeriesIds(key));
    chart.dispatchAction({ type: "highlight", seriesId: next });
    lit.current = next;
  }, [option, pointed, subject, lines]);

  // The canvas follows a zoom set by the keys or a chip, and the stored view once a drag
  // rests, also when the drag's view came out equal to the one already set.
  const dragging = drag !== null;
  useEffect(() => {
    if (dragging) return;
    chartRef.current?.dispatchAction({ type: "dataZoom", startValue: from, endValue: to });
  }, [from, to, dragging]);

  // A new layout or new saves move what the resting pointer is over: hover it afresh.
  const pointerAt = useRef<{ x: number; y: number } | null>(null);
  const rehover = useRef<() => void>(() => {});
  useEffect(() => {
    rehover.current();
  }, [option]);

  const onInit = useCallback((chart: echarts.ECharts) => {
    chartRef.current = chart;
    const zr = chart.getZr();
    let pointedKey: string | null = null;
    let shown: number | null = null;
    const inside = (x: number, y: number) => {
      const { live } = latest.current;
      return (
        x >= live.left - 6 &&
        x <= live.left + live.width + 6 &&
        y >= live.top - 16 &&
        y <= live.top + live.height + 8
      );
    };
    const columnAt = (x: number) => {
      const { props, live } = latest.current;
      const day = live.from + ((x - live.left) / live.width) * (live.to - live.from);
      return nearestColumn(props.days, day, [live.from, live.to]);
    };
    const hit = (x: number, y: number) => {
      const { props, live } = latest.current;
      if (!inside(x, y)) return { column: -1, key: null };
      const column = columnAt(x);
      if (column < 0 || props.world) return { column, key: null };
      const day = live.from + ((x - live.left) / live.width) * (live.to - live.from);
      const atSave = Math.abs(live.x(props.days[column]) - x) <= 8;
      // Lines in front first; within a role, a later series is drawn over an earlier one.
      const rank = { subject: 0, compared: 1, plain: 2, grey: 3 } as const;
      const order = props.lines
        .map((line, index) => ({ line, index }))
        .sort((a, b) => rank[a.line.role] - rank[b.line.role] || b.index - a.index);
      let key: string | null = null;
      let best = 7;
      for (const { line } of order) {
        const value =
          valueNear(line, props.days, day, column) ?? (atSave ? line.values[column] : null);
        if (value === null || value === undefined) continue;
        const distance = Math.abs(live.y(value) - y);
        if (distance < best) {
          best = distance;
          key = line.key;
        }
      }
      return { column, key };
    };
    rehover.current = () => {
      const at = pointerAt.current;
      const { column, key } = at ? hit(at.x, at.y) : { column: -1, key: null };
      const next = column >= 0 ? column : null;
      if (next !== shown) {
        shown = next;
        setHover(next);
      }
      // The line, or the save, under a resting pointer can change too.
      if (at) zr.setCursorStyle(key || column >= 0 ? "pointer" : "default");
      if (at && key !== pointedKey) {
        pointedKey = key;
        latest.current.props.onPoint(key);
      }
    };
    zr.on("mousemove", (event) => {
      pointerAt.current = { x: event.offsetX, y: event.offsetY };
      const { column, key } = hit(event.offsetX, event.offsetY);
      // A click on a line follows its country, and anywhere else on the plot selects the save.
      zr.setCursorStyle(key || column >= 0 ? "pointer" : "default");
      const next = column >= 0 ? column : null;
      if (next !== shown) {
        shown = next;
        setHover(next);
      }
      if (key !== pointedKey) {
        pointedKey = key;
        latest.current.props.onPoint(key);
      }
    });
    zr.on("globalout", () => {
      pointerAt.current = null;
      shown = null;
      setHover(null);
      if (pointedKey !== null) {
        pointedKey = null;
        latest.current.props.onPoint(null);
      }
    });
    zr.on("click", (event) => {
      const { column, key } = hit(event.offsetX, event.offsetY);
      if (key) latest.current.props.onPick(key);
      else if (column >= 0) latest.current.props.onSelect(column);
    });
    // The strip moves the view at once: the overlay follows the event, and the view
    // is kept once the hand rests.
    let timer: ReturnType<typeof setTimeout> | undefined;
    chart.on("datazoom", (event: unknown) => {
      const raw = event as {
        batch?: { start?: number; end?: number }[];
        start?: number;
        end?: number;
      };
      const at = raw.batch?.[0] ?? raw;
      const { props } = latest.current;
      // The whole is the axis, which also places the saves not read yet.
      const [first, last] = latest.current.extent;
      if (at.start === undefined || at.end === undefined) return;
      // The overlay follows the bounds ECharts applied; whole days are kept once the hand rests.
      const applied = (
        chart.getOption() as { dataZoom?: { startValue?: number; endValue?: number }[] }
      ).dataZoom?.[0];
      const view: [number, number] = [
        applied?.startValue ?? first + ((last - first) * at.start) / 100,
        applied?.endValue ?? first + ((last - first) * at.end) / 100,
      ];
      const base = props.view ?? [first, last];
      const key = `${base[0]}:${base[1]}`;
      setDrag({ key, view });
      clearTimeout(timer);
      timer = setTimeout(() => {
        // A zoom set meanwhile, by the keys or a chip, wins over this drag.
        const now = latest.current.props.view ?? [first, last];
        if (`${now[0]}:${now[1]}` === key) {
          const whole = view[0] <= first && view[1] >= last;
          latest.current.props.onZoom(whole ? null : [Math.round(view[0]), Math.round(view[1])]);
        }
        setDrag(null);
      }, 250);
    });
    return () => {
      clearTimeout(timer);
      chartRef.current = null;
    };
  }, []);

  // A scrolling table's head stands above the list, which keeps its place.
  const standingsTop = placement.layout.kind === "flow" ? TOP - 12 - (heads ? HEAD_HEIGHT : 0) : 0;
  const layout = placement.layout;
  const standingsHeight = under
    ? 0
    : layout.kind === "placed"
      ? Math.max(0, ...layout.tops.map((t, i) => t + layout.heights[i]))
      : layout.height + standingsTop + (heads ? HEAD_HEIGHT : 0);
  const tableX = width - tableWidth;
  const underHeight =
    under && layout.kind === "placed"
      ? Math.max(0, ...layout.tops.map((t, i) => t + layout.heights[i]))
      : 0;
  return (
    <div
      ref={wrapper}
      className={fill ? "relative h-full overflow-hidden" : "relative"}
      style={fill ? undefined : { minHeight: Math.max(chartHeight, standingsHeight + 4) }}
    >
      <EChart option={option} onInit={onInit} style={{ height: chartHeight, width: "100%" }} />
      <Marks
        sparse={sparse && !world}
        width={width}
        height={Math.max(chartHeight, standingsHeight + 4)}
        map={live}
        days={days}
        lines={drawn}
        rows={rows}
        values={values}
        selected={selected}
        world={world}
        subject={props.subject}
        pointed={pointed}
        comparison={props.comparison}
        placement={placement}
        scroll={scroll}
        scrollTop={scrollTop}
        tableX={tableX}
        under={under}
        palette={palette}
        dark={dark}
        format={props.format}
      />
      {marks?.map((x, i) =>
        x.day < live.from || x.day > live.to ? null : (
          <span
            key={i}
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
            style={{ left: live.x(x.day), top: TOP + plotHeight + 10 }}
          >
            <PendingMark status={x.status} />
          </span>
        ),
      )}
      <Hover
        column={hover}
        map={live}
        days={days}
        lines={drawn}
        selected={selected}
        subject={props.subject}
        pointed={pointed}
        world={world}
        palette={palette}
        dark={dark}
        format={props.format}
        fine={props.fine}
        dateOf={props.dateOf}
      />
      {props.next && (
        // Right of the only save, where the next ones come.
        <div
          className="pointer-events-none absolute flex items-end justify-center pb-6 *:pointer-events-auto"
          style={{ left: map.left + 12, width: plotWidth - 12, top: TOP, height: plotHeight }}
        >
          {props.next}
        </div>
      )}
      {lane?.tag && lane.key && (
        // The chart draws without waiting for the wars.
        <Suspense>
          <LaneOfWars
            lane={{ ...lane, tag: lane.tag }}
            onRows={setLaneRows}
            map={live}
            top={TOP + plotHeight + markRoom + LANE_GAP}
            color={
              drawn.find((line) => line.key === lane.key)?.colors.findLast(Boolean) ??
              palette.accent
            }
            palette={palette}
            dark={dark}
          />
        </Suspense>
      )}
      {!world && (
        <div
          className={under ? "relative mt-2" : "absolute"}
          style={
            under ? { height: underHeight } : { left: tableX, width: tableWidth, top: standingsTop }
          }
        >
          <MemoStandings
            rows={rows}
            layout={placement.layout}
            label={props.label}
            narrow={narrow}
            heads={heads}
            columns={columns ?? undefined}
            splitWidth={barWidth}
            sinceWidth={sinceWidth}
            under={under}
            greyColor={palette.field}
            pointed={pointed}
            focusKey={props.focusKey}
            focused={props.focused}
            onPick={props.onPick}
            onPoint={props.onPoint}
            onFocusRow={props.onFocusRow}
            onScroll={setScrollTop}
          />
        </div>
      )}
    </div>
  );
}

type LaneOfWarsProps = {
  lane: NonNullable<HistoryChartProps["lane"]> & { tag: string };
  onRows: (rows: number) => void;
  map: PlotMap;
  top: number;
  color: string;
  palette: Palette;
  dark: boolean;
};

/**
 * The followed country's wars, as the open save has them. The save, the
 * country and its color are deferred together, so the lane shows one
 * country's wars in its own color until the next one's come, a few
 * milliseconds later. A fallback in between would hold the new wars back for
 * React's 300 ms reveal throttle.
 */
function LaneOfWars({ lane, color, ...props }: LaneOfWarsProps) {
  const save = useEu4SaveKey();
  const wanted = useMemo(() => ({ save, tag: lane.tag, color }), [save, lane.tag, color]);
  // Empty at first, so even the first wars come in a deferred render, not after a fallback.
  const asked = useDeferredValue(wanted, null);
  return asked && <WarsOf {...props} lane={lane} {...asked} stale={asked !== wanted} />;
}

function WarsOf({
  lane,
  onRows,
  save,
  tag,
  ...drawn
}: Omit<LaneOfWarsProps, "lane"> & {
  lane: LaneOfWarsProps["lane"];
  save: number;
  tag: string;
  stale: boolean;
}) {
  const wars = useSuspenseQuery(countryWarsQuery(save, tag)).data;
  const { bars, rows } = useMemo(() => laneBars(wars, lane.end), [wars, lane.end]);
  // The lane keeps its height until the next country's rows come.
  useLayoutEffect(() => onRows(rows), [onRows, rows]);
  return (
    <WarLane
      {...drawn}
      wars={wars}
      bars={bars}
      rows={rows}
      end={lane.end}
      casualties={lane.casualties}
      onOpen={lane.onOpen}
    />
  );
}

/** A line's value at a day between the two saves around it, or null where it has no join. */
function valueNear(line: ChartLine, days: readonly number[], day: number, column: number) {
  const i = days[column] <= day ? column : column - 1;
  const a = line.values[i];
  const b = line.values[i + 1];
  if (
    i < 0 ||
    i + 1 >= days.length ||
    a === null ||
    a === undefined ||
    b === null ||
    b === undefined
  )
    return null;
  return a + ((b - a) * (day - days[i])) / (days[i + 1] - days[i] || 1);
}
