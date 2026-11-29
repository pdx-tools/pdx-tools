import { adaptiveDuration, withUpdateMotion } from "./chartMotion";
import type { createGpuScatter, gpuScatterOption } from "./gpuScatter";
import { memo, useEffect, useEffectEvent, useRef } from "react";
import type * as echarts from "echarts/core";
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

export const EChart = memo(function EChart({
  option,
  style,
  onInit,
  className,
  gpuScatter = false,
}: EChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const gpuRef = useRef<{
    scatter: NonNullable<ReturnType<typeof createGpuScatter>>;
    option: typeof gpuScatterOption;
  }>(undefined);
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
    const gpu = gpuRef.current;
    chart.setOption(gpu ? gpu.option(next) : next, { notMerge: true });
    gpu?.scatter.update(next);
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
    let disposed = false;

    const resize = (syncGpu = true) => {
      const chart = chartRef.current;
      if (!chart || !visibleRef.current) return;
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (width === 0 || height === 0 || (width === size.width && height === size.height)) return;
      size = { width, height };
      chart.resize();
      if (syncGpu) gpuRef.current?.scatter.resize();
    };

    const activate = async () => {
      // ECharts (and the WebGL scatter layer) load with the first chart that shows,
      // not with the code that imports this.
      // A failed load gives undefined once `vite:preloadError` has offered a reload.
      const [core, gpuMod] = await Promise.all([
        import("./echartsCore").catch(() => undefined),
        gpuScatter ? import("./gpuScatter").catch(() => undefined) : Promise.resolve(undefined),
      ]);
      if (disposed || !core) return;
      if (!chartRef.current) {
        const chart = core.init(container, theme);
        chartRef.current = chart;
        if (gpuScatter && gpuMod) {
          const scatter = gpuMod.createGpuScatter(chart, () => {
            gpuRef.current?.scatter.dispose();
            gpuRef.current = undefined;
            appliedRef.current = null;
            applyOption();
          });
          if (scatter) gpuRef.current = { scatter, option: gpuMod.gpuScatterOption };
        }
        size = { width: container.clientWidth, height: container.clientHeight };
        cleanup = onInitEvent(chart);
      } else {
        // If a new option is pending, only resize ECharts here so WebGL rebuilds once in applyOption.
        resize(!hasPendingOption());
      }
      if (visibleRef.current) gpuRef.current?.scatter.resume();
      else gpuRef.current?.scatter.pause();
      applyOption();
    };

    // Defer initializing off-screen charts and hold updates while clipped/hidden.
    const visibility =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver((entries) => {
            const entry = entries.at(-1);
            if (!entry) return;
            visibleRef.current = entry.isIntersecting;
            if (entry.isIntersecting) void activate();
            else gpuRef.current?.scatter.pause();
          })
        : null;
    visibleRef.current = !visibility;
    if (visibility) visibility.observe(container);
    else void activate();

    const resizeObserver = new ResizeObserver(() => {
      if (rafId != null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => resize(true));
    });
    resizeObserver.observe(container);

    return () => {
      disposed = true;
      if (rafId != null) cancelAnimationFrame(rafId);
      visibility?.disconnect();
      resizeObserver.disconnect();
      gpuRef.current?.scatter.dispose();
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
