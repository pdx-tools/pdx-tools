import type * as echarts from "echarts/core";

/**
 * Isolated adapters for ECharts 6.1 / ZRender internals used by the WebGL
 * scatter layer. Keep private access here so version upgrades have one surface
 * to audit and callers can fail closed back to Canvas rendering.
 */

export interface CartesianAxisInternal extends echarts.Axis {
  toGlobalCoord(value: number): number;
}

export interface Cartesian2DCoord {
  type?: string;
  master: { getRect(): { x: number; y: number; width: number; height: number } };
  getBaseAxis(): CartesianAxisInternal;
  getOtherAxis(axis: echarts.Axis): CartesianAxisInternal;
  getAxis?(dim: "x" | "y"): CartesianAxisInternal | undefined;
}

interface EChartsSeriesInternal {
  coordinateSystem?: Cartesian2DCoord;
}

interface EChartsGlobalModel {
  eachSeries(visit: (series: EChartsSeriesInternal) => void): void;
  getSeriesByIndex?(seriesIndex: number): EChartsSeriesInternal | undefined;
}

function getChartModel(chart: echarts.ECharts): EChartsGlobalModel | undefined {
  const accessor = chart as unknown as { getModel?: () => EChartsGlobalModel | undefined };
  return typeof accessor.getModel === "function" ? accessor.getModel() : undefined;
}

export function getCartesian2DCoord(
  chart: echarts.ECharts,
  seriesIndex: number,
): Cartesian2DCoord | undefined {
  const model = getChartModel(chart);
  if (!model) return undefined;
  let found: EChartsSeriesInternal | undefined;
  if (typeof model.getSeriesByIndex === "function") {
    found = model.getSeriesByIndex(seriesIndex);
  } else {
    let idx = 0;
    model.eachSeries((series) => {
      if (idx === seriesIndex) found = series;
      idx++;
    });
  }
  const coord = found?.coordinateSystem;
  return coord?.type === "cartesian2d" ? coord : undefined;
}

/**
 * Look up an existing ZRender canvas for `zlevel` without mutating Painter's
 * layer table (unlike `painter.getLayer(zlevel)` which creates missing layers).
 */
export function findZLevelCanvas(chart: echarts.ECharts, zlevel: number): HTMLCanvasElement | null {
  const painter = chart.getZr().painter as unknown as {
    getLayers?: () => Record<number, { dom?: HTMLElement } | undefined> | undefined;
    getViewportRoot?: () => HTMLElement;
  };
  const layerDom = painter.getLayers?.()?.[zlevel]?.dom;
  if (layerDom instanceof HTMLCanvasElement) return layerDom;
  const viewport = painter.getViewportRoot?.();
  return (
    viewport?.querySelector<HTMLCanvasElement>(`canvas[data-zr-dom-id^="zr_${zlevel}."]`) ?? null
  );
}

export function refreshZRenderImmediately(chart: echarts.ECharts): void {
  chart.getZr().refreshImmediately();
}

export function setZRenderCursor(chart: echarts.ECharts, cursor: string): void {
  chart.getZr().setCursorStyle(cursor);
}
