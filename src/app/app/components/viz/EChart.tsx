import { adaptiveDuration, withUpdateMotion } from "./chartMotion";
import { createGpuScatter, gpuScatterOption } from "./gpuScatter";
import { memo, useEffect, useEffectEvent, useRef } from "react";
import * as echarts from "echarts/core";
import {
  PieChart,
  BarChart,
  LineChart,
  ScatterChart,
  TreemapChart,
  HeatmapChart,
  SankeyChart,
  CustomChart,
} from "echarts/charts";
import {
  TooltipComponent,
  GridComponent,
  LegendComponent,
  TitleComponent,
  DataZoomComponent,
  DatasetComponent,
  GraphicComponent,
  MarkLineComponent,
  VisualMapComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { LabelLayout } from "echarts/features";
import type { ComposeOption } from "echarts/core";
import { useGameTheme } from "@/components/GameThemeProvider";
import { chartTheme } from "./echartsTheme";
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

// Register the required components and charts
echarts.use([
  PieChart,
  BarChart,
  LineChart,
  ScatterChart,
  TreemapChart,
  HeatmapChart,
  SankeyChart,
  CustomChart,
  TooltipComponent,
  DataZoomComponent,
  DatasetComponent,
  GraphicComponent,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  TitleComponent,
  VisualMapComponent,
  CanvasRenderer,
  LabelLayout,
]);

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
  className?: string;
  /** Render a single circular scatterplot's points on the GPU. */
  gpuScatter?: boolean;
}

export const escapeEChartsHtml = (value: unknown) =>
  echarts.format.encodeHTML(value == null ? "" : String(value));

export const EChart = memo(function EChart({
  option,
  style,
  onInit,
  className,
  gpuScatter = false,
}: EChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const gpuRef = useRef<ReturnType<typeof createGpuScatter>>(undefined);
  const theme = chartTheme(useGameTheme()?.theme);
  const onInitEvent = useEffectEvent((chart: echarts.ECharts) => onInit?.(chart));

  const visibleRef = useRef(false);
  const appliedRef = useRef<EChartProps["option"] | null>(null);
  const lastUpdateRef = useRef<{ option: EChartProps["option"]; at: number } | null>(null);

  const applyOption = useEffectEvent(() => {
    const chart = chartRef.current;
    if (!chart || !visibleRef.current || appliedRef.current === option) return;
    const now = performance.now();
    const isSameOption = lastUpdateRef.current?.option === option;
    const duration = isSameOption ? 0 : adaptiveDuration(lastUpdateRef.current?.at ?? null, now);
    const resolved = typeof option === "function" ? option(chart) : option;
    const next = withUpdateMotion(resolved, duration);
    chart.setOption(gpuRef.current ? gpuScatterOption(next) : next, { notMerge: true });
    gpuRef.current?.update(next);
    appliedRef.current = option;
    if (!isSameOption) lastUpdateRef.current = { option, at: now };
  });

  const hasPendingOption = useEffectEvent(() => appliedRef.current !== option);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let rafId: number | undefined;
    let cleanup: void | (() => void);
    let size = { width: 0, height: 0 };

    const resize = (syncGpu = true) => {
      const chart = chartRef.current;
      if (!chart || !visibleRef.current) return;
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (width === 0 || height === 0 || (width === size.width && height === size.height)) return;
      size = { width, height };
      chart.resize();
      if (syncGpu) gpuRef.current?.resize();
    };

    const activate = () => {
      if (!chartRef.current) {
        const chart = echarts.init(container, theme);
        chartRef.current = chart;
        if (gpuScatter) {
          gpuRef.current = createGpuScatter(chart, () => {
            gpuRef.current?.dispose();
            gpuRef.current = undefined;
            appliedRef.current = null;
            applyOption();
          });
        }
        size = { width: container.clientWidth, height: container.clientHeight };
        cleanup = onInitEvent(chart);
      } else {
        // If a new option is pending, only resize ECharts here so WebGL rebuilds once in applyOption.
        resize(!hasPendingOption());
      }
      gpuRef.current?.resume();
      applyOption();
    };

    // Defer initializing off-screen charts and hold updates while clipped/hidden.
    const visibility =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver((entries) => {
            const entry = entries.at(-1);
            if (!entry) return;
            visibleRef.current = entry.isIntersecting;
            if (entry.isIntersecting) activate();
            else gpuRef.current?.pause();
          })
        : null;
    visibleRef.current = !visibility;
    if (visibility) visibility.observe(container);
    else activate();

    const resizeObserver = new ResizeObserver(() => {
      if (rafId != null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => resize(true));
    });
    resizeObserver.observe(container);

    return () => {
      if (rafId != null) cancelAnimationFrame(rafId);
      visibility?.disconnect();
      resizeObserver.disconnect();
      gpuRef.current?.dispose();
      gpuRef.current = undefined;
      cleanup?.();
      chartRef.current?.dispose();
      chartRef.current = null;
      appliedRef.current = null;
      lastUpdateRef.current = null;
    };
  }, [gpuScatter, theme]);

  useEffect(() => {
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
