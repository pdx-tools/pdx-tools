import { useEffectEvent, useRef, useState } from "react";
import * as echarts from "echarts/core";
import type { EChartsOption } from "@/components/viz";
import { chartInk, neutralFill } from "@/components/viz/echartsTheme";
import { GameButton } from "../../components";

/**
 * The space around the plot of a scatter. The plot does not move for long
 * tick text, because the box zoom and the labels find it by these numbers.
 */
export const SCATTER_GRID = {
  left: 56,
  right: 24,
  top: 32,
  bottom: 44,
  outerBoundsMode: "none",
} as const;

/** A drag must be this many px wide and high to zoom */
const MIN_BOX = 8;

/** ECharts takes a move of this many px or less from the press as a click */
const CLICK_SLOP = 4;

/** A name of a log axis says so, because the shape of the dots depends on it. */
const LOG_SUFFIX = ", log scale";
export const logName = (name: string) => `${name}${LOG_SUFFIX}`;

/** A zoom of a log axis that spans less than this ratio is linear, so that it has ticks. */
const LOG_ZOOM_RATIO = 30;

const tidy = (value: number) => Number(value.toPrecision(12));

/** A zoomed linear axis: its ends and the step between its ticks */
export interface LinearZoom {
  min: number;
  max: number;
  /**
   * With a step, both ends are ticks. With none, the chart picks the ticks
   * from the min, and the ends have no text, so that it does not crowd a tick.
   */
  interval?: number;
}

/**
 * The axis of a linear zoom to `lo`..`hi`. The step is 1, 2 or 5 times a
 * power of 10 and gives 4 ticks or more, and the ends go out to a step. A
 * box that starts above the floor does not go down to it, because the box
 * left out the dots there. Then the axis starts at the box, with no step.
 */
export function linearZoom(lo: number, hi: number, floor = 0): LinearZoom {
  const range = hi - lo;
  const decade = 10 ** Math.floor(Math.log10(range / 4));
  if (!(range > 0) || !(decade > 0) || !Number.isFinite(decade)) return { min: lo, max: hi };
  const interval = tidy(([5, 2, 1].find((m) => m * decade * 4 <= range) ?? 1) * decade);
  // A division can miss a whole number by a float error, which adds a step.
  const steps = (v: number) => {
    const q = v / interval;
    return Math.abs(q - Math.round(q)) < 1e-9 ? Math.round(q) : q;
  };
  const min = tidy(Math.floor(steps(lo)) * interval);
  const max = tidy(Math.ceil(steps(hi)) * interval);
  // A box too small to round keeps its own ends.
  if (!(min <= lo && hi <= max && min < max)) return { min: lo, max: hi };
  if (lo > floor && min <= floor) return { min: lo, max };
  return { min, max, interval };
}

/** The ends of a log axis zoomed to `lo`..`hi`: 1, 2 or 5 times a power of 10 */
export function logZoom(lo: number, hi: number): { min: number; max: number } {
  const decade = (v: number) => 10 ** Math.floor(Math.log10(v));
  const down = decade(lo);
  const up = decade(hi);
  const min = tidy(([5, 2, 1].find((m) => m * down <= lo * (1 + 1e-9)) ?? 1) * down);
  const max = tidy(([1, 2, 5, 10].find((m) => m * up >= hi * (1 - 1e-9)) ?? 10) * up);
  // A box too small to round keeps its own ends.
  const holds = min > 0 && Number.isFinite(max) && min < max && min <= lo && hi <= max;
  return holds ? { min, max } : { min: lo, max: hi };
}

interface AxisOption {
  type?: string;
  name?: string;
  min?: unknown;
  axisLabel?: object;
}

/**
 * The axes of a scatter zoomed to a box. A log axis stays log only when the
 * box spans a ratio of 30 or more, or has the floor. Two log axes, which
 * share one scale, both stay log or both become linear, so that a diagonal
 * stays straight.
 */
export function zoomedAxes<X extends AxisOption, Y extends AxisOption>(
  axes: { x: X; y: Y },
  range: { x: [number, number]; y: [number, number] },
): { x: X; y: Y } {
  // Tick text has three digits, so a linear zoom spans at least 5% of its values.
  const widen = (lo: number, hi: number): [number, number] => {
    const extra = Math.max(0, 0.05 * Math.max(Math.abs(lo), Math.abs(hi)) - (hi - lo)) / 2;
    return [lo - extra, hi + extra];
  };
  // A log axis has values at 0 or under on its floor. A box that starts at
  // the floor, or a tenth of its range over it, stays log, because a linear
  // axis would show them at the floor's value.
  const staysLog = (axis: AxisOption, [lo, hi]: [number, number]) => {
    if (axis.type !== "log") return false;
    if (hi / lo >= LOG_ZOOM_RATIO) return true;
    const [min, max] = widen(lo, hi);
    return typeof axis.min === "number" && min - axis.min <= (max - min) / 10;
  };
  let logX = staysLog(axes.x, range.x);
  let logY = staysLog(axes.y, range.y);
  if (axes.x.type === "log" && axes.y.type === "log") logX = logY = logX || logY;

  const zoom = <A extends AxisOption>(axis: A, [lo, hi]: [number, number], log: boolean): A => {
    const label = { ...axis.axisLabel, showMinLabel: true, showMaxLabel: true };
    if (log) {
      // The floor holds the values at 0 or under, so the zoom does not go under it.
      const floor = typeof axis.min === "number" ? axis.min : 0;
      const ends = logZoom(Math.max(lo, floor), hi);
      return { ...axis, min: Math.max(ends.min, floor), max: ends.max, axisLabel: label };
    }
    const name = axis.name?.endsWith(LOG_SUFFIX)
      ? axis.name.slice(0, -LOG_SUFFIX.length)
      : axis.name;
    // A log axis that becomes linear has its floor values at the floor.
    const floor = axis.type === "log" && typeof axis.min === "number" ? axis.min : 0;
    const { min, max, interval } = linearZoom(...widen(lo, hi), floor);
    const ends = interval !== undefined;
    return {
      ...axis,
      type: "value",
      name,
      min,
      max,
      interval,
      axisLabel: { ...label, showMinLabel: ends, showMaxLabel: ends },
    };
  };
  return { x: zoom(axes.x, range.x, logX), y: zoom(axes.y, range.y, logY) };
}

/** The values that a box zoom shows on each axis */
export interface ZoomWindow {
  x: [number, number];
  y: [number, number];
}

/** True for a point, at its place on the chart, that a zoom shows */
export function inWindow([x, y]: readonly [number, number], window: ZoomWindow): boolean {
  return x >= window.x[0] && x <= window.x[1] && y >= window.y[0] && y <= window.y[1];
}

/** A box drawn over a scatter, in px and in values */
interface PixelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}
interface PlotEdges {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
interface ZoomBox {
  /** The values at the drawn box's corners */
  range: ZoomWindow;
  drawn: PixelBox;
  plot: PlotEdges;
  /** The values at the plot's corners before the zoom */
  axes: ZoomWindow;
}

/** A box edge this close in px to the plot's floor reaches it: the size of a floor marker */
const FLOOR_SNAP = 10;
/** A box edge this close in px to the plot's far end reaches it */
const END_SNAP = 2;

/**
 * The window of a box. A side drawn at the plot's edge goes to the axis's end,
 * so that it holds the dots on a floor and markers drawn over the edge, such as
 * a corner wedge, but not dots that the plot clips. `hair` widens such a side
 * by that share of its value, for a list that must keep a dot on the end.
 */
export function snapToEdges(
  range: ZoomWindow,
  drawn: PixelBox,
  plot: PlotEdges,
  axes: ZoomWindow,
  /** The sides that are a log floor, which holds markers drawn over the edge */
  floors: { x: boolean; y: boolean },
  hair = 0,
): ZoomWindow {
  const near = (a: number, b: number, floor: boolean) =>
    Math.abs(a - b) <= (floor ? FLOOR_SNAP : END_SNAP);
  const out = (end: number, sign: number) => end + sign * Math.abs(end) * hair;
  return {
    x: [
      near(drawn.x, plot.left, floors.x) ? out(axes.x[0], -1) : range.x[0],
      near(drawn.x + drawn.width, plot.right, false) ? out(axes.x[1], 1) : range.x[1],
    ],
    y: [
      near(drawn.y + drawn.height, plot.bottom, floors.y) ? out(axes.y[0], -1) : range.y[0],
      near(drawn.y, plot.top, false) ? out(axes.y[1], 1) : range.y[1],
    ],
  };
}

type Pixel = [number, number];

function plotOf(chart: echarts.ECharts) {
  return {
    left: SCATTER_GRID.left,
    top: SCATTER_GRID.top,
    right: chart.getWidth() - SCATTER_GRID.right,
    bottom: chart.getHeight() - SCATTER_GRID.bottom,
  };
}

function boxOf(a: Pixel, b: Pixel) {
  return {
    x: Math.min(a[0], b[0]),
    y: Math.min(a[1], b[1]),
    width: Math.abs(a[0] - b[0]),
    height: Math.abs(a[1] - b[1]),
  };
}

/** How a zoom draws a chart: an option made for a zoom can show more, such as more names */
export interface ZoomView {
  zoomed: boolean;
}

type ScatterOption = EChartsOption | ((chart: echarts.ECharts, view?: ZoomView) => EChartsOption);

const resolve = (option: ScatterOption, chart: echarts.ECharts, view: ZoomView) =>
  typeof option === "function" ? option(chart, view) : option;

/**
 * Drag a box over a scatter to zoom each axis to the box: the chart draws
 * again with its option and new ends on the axes. `option` is the option of
 * the chart, with one x axis and one y axis. A new option draws the chart
 * again with no zoom.
 */
export function useBoxZoom(option: ScatterOption) {
  // The option that the zoom is for, and its window. In a box, because an option can be a function.
  const [zoomedFor, setZoomedFor] = useState<{
    option: ScatterOption;
    window: ZoomWindow;
  } | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  const zoomChart = useEffectEvent((chart: echarts.ECharts, box: ZoomBox) => {
    const base = resolve(option, chart, { zoomed: true });
    if (Array.isArray(base.xAxis) || Array.isArray(base.yAxis)) return;
    const x = base.xAxis ?? {};
    const y = base.yAxis ?? {};
    // A log axis's floor holds markers past it, while the zoom still shows that floor.
    const atFloor = (axis: AxisOption, end: number) =>
      axis.type === "log" &&
      typeof axis.min === "number" &&
      Math.abs(end - axis.min) <= axis.min * 1e-6;
    const floors = { x: atFloor(x, box.axes.x[0]), y: atFloor(y, box.axes.y[0]) };
    // The axes and the list take the same snapped box, so the list holds what the plot shows.
    const range = snapToEdges(box.range, box.drawn, box.plot, box.axes, floors);
    const shown = snapToEdges(box.range, box.drawn, box.plot, box.axes, floors, 1e-9);
    const axes = zoomedAxes({ x, y }, range);
    chart.setOption({ ...base, xAxis: axes.x, yAxis: axes.y }, { notMerge: true });
    setZoomedFor({ option, window: shown });
  });

  const attach = (chart: echarts.ECharts) => {
    chartRef.current = chart;
    // A new chart starts with no zoom, such as after a change of theme.
    setZoomedFor(null);
    const zr = chart.getZr();
    const dom = chart.getDom();
    let drag: { pointerId: number; start: Pixel; end: Pixel | null } | null = null;
    let box: echarts.graphic.Rect | null = null;

    const local = (ev: MouseEvent): Pixel => {
      const rect = dom.getBoundingClientRect();
      return [ev.clientX - rect.left, ev.clientY - rect.top];
    };

    const inPlot = ([x, y]: Pixel) => {
      const plot = plotOf(chart);
      return x >= plot.left && x <= plot.right && y >= plot.top && y <= plot.bottom;
    };

    const clamp = ([x, y]: Pixel): Pixel => {
      const plot = plotOf(chart);
      return [
        Math.min(Math.max(x, plot.left), plot.right),
        Math.min(Math.max(y, plot.top), plot.bottom),
      ];
    };

    const noSelect = (ev: Event) => ev.preventDefault();

    /** Ends the drag with no zoom */
    const stop = () => {
      if (drag && dom.hasPointerCapture(drag.pointerId)) dom.releasePointerCapture(drag.pointerId);
      drag = null;
      dom.style.cursor = "";
      if (box && !chart.isDisposed()) zr.remove(box);
      box = null;
      document.removeEventListener("selectstart", noSelect);
    };

    const zoomTo = (drawn: ReturnType<typeof boxOf>) => {
      const corner = (pixel: Pixel) => chart.convertFromPixel({ gridIndex: 0 }, pixel);
      const [x0 = 0, y0 = 0] = corner([drawn.x, drawn.y + drawn.height]);
      const [x1 = 0, y1 = 0] = corner([drawn.x + drawn.width, drawn.y]);
      const range: ZoomWindow = { x: [x0, x1], y: [y0, y1] };
      const plot = plotOf(chart);
      const [ax0 = 0, ay0 = 0] = corner([plot.left, plot.bottom]);
      const [ax1 = 0, ay1 = 0] = corner([plot.right, plot.top]);
      const axes: ZoomWindow = { x: [ax0, ax1], y: [ay0, ay1] };
      zoomChart(chart, { range, drawn, plot, axes });

      // The release of the drag is also a click, which must not select the dot under it.
      const swallow = (ev: MouseEvent) => ev.stopPropagation();
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
    };

    // The element stays for the next chart after a change of theme, so the
    // listeners go with this chart. A drag can leave the chart before the
    // chart takes the pointer, so its moves come from the document.
    const listeners = new AbortController();
    const on = <K extends keyof HTMLElementEventMap>(
      type: K,
      handler: (ev: HTMLElementEventMap[K]) => void,
      target: HTMLElement | Document = dom,
    ) => target.addEventListener(type, handler as EventListener, { signal: listeners.signal });

    // A new press, or a switch to another window, ends a drag whose release
    // did not come, so that no other chart's drag takes its moves.
    document.addEventListener("pointerdown", stop, { capture: true, signal: listeners.signal });
    window.addEventListener("blur", stop, { signal: listeners.signal });

    on("pointerdown", (ev) => {
      if (!ev.isPrimary || ev.button !== 0) return;
      const at = local(ev);
      if (!inPlot(at)) return;
      // No capture yet, so that a click stays on the dot under it.
      drag = { pointerId: ev.pointerId, start: at, end: null };
    });

    // A crosshair over the plot shows that a drag zooms. The chart sets the
    // cursor on mousemove first, and a dot keeps its own.
    const root = zr.painter.getViewportRoot();
    on("mousemove", (ev) => {
      if (root.style.cursor !== "default" || !inPlot(local(ev))) return;
      zr.setCursorStyle("crosshair");
    });

    on(
      "pointermove",
      (ev) => {
        if (drag?.pointerId !== ev.pointerId) return;
        // A release that did not come here ends the drag with no zoom.
        if ((ev.buttons & 1) === 0) {
          stop();
          return;
        }
        const at = local(ev);
        if (!drag.end) {
          if (Math.hypot(at[0] - drag.start[0], at[1] - drag.start[1]) <= CLICK_SLOP) return;
          // A drag: the chart keeps the pointer until the release.
          dom.setPointerCapture(ev.pointerId);
          dom.style.cursor = "crosshair";
          chart.dispatchAction({ type: "hideTip" });
          document.addEventListener("selectstart", noSelect);
        }
        drag.end = clamp(at);
        const shape = boxOf(drag.start, drag.end);
        if (box) {
          box.setShape(shape);
        } else {
          box = new echarts.graphic.Rect({
            shape,
            style: {
              fill: neutralFill,
              stroke: chartInk.secondary,
              lineWidth: 1,
              lineDash: [4, 3],
            },
            silent: true,
            z: 100,
          });
          zr.add(box);
        }
      },
      document,
    );

    on(
      "pointerup",
      (ev) => {
        if (drag?.pointerId !== ev.pointerId) return;
        // The box goes to the release, which can come with no move before it.
        const drawn = boxOf(drag.start, clamp(local(ev)));
        stop();
        if (drawn.width >= MIN_BOX && drawn.height >= MIN_BOX) zoomTo(drawn);
      },
      document,
    );

    // A touch that scrolls the page cancels the box.
    const cancel = (ev: PointerEvent) => {
      if (drag?.pointerId === ev.pointerId) stop();
    };
    on("pointercancel", cancel, document);
    // Only the capture of the chart: a pen also loses its first capture, on
    // the canvas, when the chart takes the pointer.
    on("lostpointercapture", (ev) => {
      if (ev.target === dom) cancel(ev);
    });

    return () => {
      stop();
      listeners.abort();
    };
  };

  const reset = () => {
    const chart = chartRef.current;
    if (chart && !chart.isDisposed())
      chart.setOption(resolve(option, chart, { zoomed: false }), { notMerge: true });
    setZoomedFor(null);
  };

  const zoomed = zoomedFor?.option === option;
  /** The box of the zoom, before its axes round out: what a list of the zoom shows. A side at the plot's edge is open. */
  const zoomWindow = zoomed ? zoomedFor.window : null;
  return { attach, zoomed, window: zoomWindow, reset };
}

/** A button over the top right of a zoomed scatter */
export function ResetZoom({ zoom }: { zoom: ReturnType<typeof useBoxZoom> }) {
  if (!zoom.zoomed) return null;
  return (
    <GameButton className="absolute top-0 right-6" onClick={zoom.reset}>
      Reset zoom
    </GameButton>
  );
}
