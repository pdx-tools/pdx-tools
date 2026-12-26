import { adaptiveDuration, withUpdateMotion } from "./chartMotion";
import { memo, useCallback, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type * as echarts from "echarts/core";
import type * as EChartsCore from "./echartsCore";
import type { ComposeOption } from "echarts/core";
import { useGameTheme } from "@/components/GameThemeProvider";
import { captureException } from "@/lib/captureException";
import { useChartTheme } from "./echartsTheme";
import type {
  PieSeriesOption,
  BarSeriesOption,
  LineSeriesOption,
  ScatterSeriesOption,
  TreemapSeriesOption,
  HeatmapSeriesOption,
  SankeySeriesOption,
  CustomSeriesOption,
} from "echarts/charts";
import type {
  TooltipComponentOption,
  GridComponentOption,
  LegendComponentOption,
  TitleComponentOption,
  DataZoomComponentOption,
  DatasetComponentOption,
  GraphicComponentOption,
  VisualMapComponentOption,
} from "echarts/components";

// Compose option type from only the charts and components we use
export type EChartsOption = ComposeOption<
  | PieSeriesOption
  | BarSeriesOption
  | LineSeriesOption
  | ScatterSeriesOption
  | TreemapSeriesOption
  | HeatmapSeriesOption
  | SankeySeriesOption
  | CustomSeriesOption
  | TooltipComponentOption
  | GridComponentOption
  | LegendComponentOption
  | TitleComponentOption
  | DataZoomComponentOption
  | DatasetComponentOption
  | GraphicComponentOption
  | VisualMapComponentOption
>;

export interface EChartProps {
  /** The option, or a function that makes it from the chart, for an option that reads the chart */
  option: EChartsOption | ((chart: echarts.ECharts) => EChartsOption);
  style?: React.CSSProperties;
  /** Called for each new chart. A function that it gives back runs before the chart goes. */
  onInit?: (chart: echarts.ECharts) => void | (() => void);
  /** Handlers for the chart's events. Each event calls the latest handler. */
  onEvents?: ChartEvents;
  className?: string;
}

const chartEventNames = ["click", "mouseover", "mouseout"] as const;
export type ChartEvents = Partial<
  Record<(typeof chartEventNames)[number], (params: echarts.ECElementEvent) => void>
>;

const entities: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Escape a value for an HTML tooltip, as `echarts.format.encodeHTML` does */
export const escapeEChartsHtml = (value: unknown) =>
  value == null ? "" : String(value).replace(/[&<>"']/g, (c) => entities[c]);

/**
 * The chart that an `EChart` shows, for effects that listen to it. Give
 * `onInit` to the `EChart`. The chart is null until it loads, and a new chart
 * replaces it after a change of theme.
 */
export function useEChartInstance() {
  const [chart, setChart] = useState<echarts.ECharts | null>(null);
  const onInit = useCallback((next: echarts.ECharts) => {
    setChart(next);
    return () => setChart(null);
  }, []);
  return [chart, onInit] as const;
}

/** ECharts, once the first chart that showed has loaded it. */
let loaded: typeof EChartsCore | undefined;

export const EChart = memo(function EChart({
  option,
  style,
  onInit,
  onEvents,
  className,
}: EChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  // The theme is the shown scheme's, so a change of scheme draws the chart anew.
  const theme = useChartTheme(useGameTheme()?.theme);
  const onInitEvent = useEffectEvent((chart: echarts.ECharts) => onInit?.(chart));
  const onChartEvent = useEffectEvent((name: keyof ChartEvents, params: echarts.ECElementEvent) =>
    onEvents?.[name]?.(params),
  );

  const visibleRef = useRef(false);
  const appliedRef = useRef<EChartProps["option"] | null>(null);
  const lastUpdateRef = useRef<{ option: EChartProps["option"]; at: number } | null>(null);

  /**
   * Fit the chart to its box, which a new layout may have changed. One that is
   * scrolled out of view fits too, since its canvas would widen what scrolls.
   */
  const fit = useEffectEvent(() => {
    const chart = chartRef.current;
    const container = containerRef.current;
    if (!chart || !container) return;
    const { clientWidth: width, clientHeight: height } = container;
    if (width && height && (width !== chart.getWidth() || height !== chart.getHeight()))
      chart.resize();
  });

  const applyOption = useEffectEvent(() => {
    const chart = chartRef.current;
    if (!chart || !visibleRef.current || appliedRef.current === option) return;
    // The option is drawn at the size it is for, as both come in one render.
    fit();
    const now = performance.now();
    const isSameOption = lastUpdateRef.current?.option === option;
    const duration = isSameOption ? 0 : adaptiveDuration(lastUpdateRef.current?.at ?? null, now);
    const resolved = typeof option === "function" ? option(chart) : option;
    chart.setOption(withUpdateMotion(resolved, duration), { notMerge: true });
    appliedRef.current = option;
    if (!isSameOption) lastUpdateRef.current = { option, at: now };
  });

  // A layout effect, so a chart that mounts on screen once ECharts is loaded draws before the
  // first paint: a new chart never shows an empty plot.
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let rafId: number | undefined;
    let cleanup: void | (() => void);
    let disposed = false;

    const start = (core: typeof EChartsCore) => {
      if (disposed) return;
      if (!chartRef.current) {
        const chart = core.init(container, theme);
        chartRef.current = chart;
        for (const name of chartEventNames)
          chart.on(name, (params: echarts.ECElementEvent) => onChartEvent(name, params));
        cleanup = onInitEvent(chart);
      } else {
        fit();
      }
      applyOption();
    };
    const activate = () => {
      if (loaded) return start(loaded);
      // ECharts loads with the first chart that shows, not with the code that imports this.
      void import("./echartsCore").then((core) => {
        loaded = core;
        start(core);
      }, captureException);
    };

    // Defer initializing off-screen charts and hold updates while clipped/hidden.
    const visibility =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver((entries) => {
            const entry = entries.at(-1);
            if (!entry) return;
            visibleRef.current = entry.isIntersecting;
            if (entry.isIntersecting) activate();
          })
        : null;
    const box = container.getBoundingClientRect();
    visibleRef.current =
      !visibility ||
      (!!loaded &&
        box.bottom > 0 &&
        box.right > 0 &&
        box.top < innerHeight &&
        box.left < innerWidth);
    if (visibleRef.current) activate();
    visibility?.observe(container);

    const resizeObserver = new ResizeObserver(() => {
      if (rafId != null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => fit());
    });
    resizeObserver.observe(container);

    return () => {
      disposed = true;
      if (rafId != null) cancelAnimationFrame(rafId);
      visibility?.disconnect();
      resizeObserver.disconnect();
      cleanup?.();
      chartRef.current?.dispose();
      chartRef.current = null;
      appliedRef.current = null;
      lastUpdateRef.current = null;
    };
  }, [theme]);

  useLayoutEffect(() => {
    applyOption();
  }, [option]);

  return (
    <div
      className={className}
      ref={containerRef}
      style={style || { height: "400px", width: "100%" }}
    />
  );
});
