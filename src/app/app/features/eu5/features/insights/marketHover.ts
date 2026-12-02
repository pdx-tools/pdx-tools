import type * as echarts from "echarts/core";

/** Sets the hovered market, or none */
export type MarketHoverSetter = (market: number | null) => void;

/**
 * Reports the market under the pointer on a chart. A move over a mark names its
 * market, or none for a mark such as a median; blank space and leaving clear it.
 * Following each move, rather than enter and leave, keeps it right after a
 * resize or a redraw moves the dots.
 */
export function followChartHover(
  chart: echarts.ECharts,
  marketAt: (params: echarts.ECElementEvent) => number | null,
  onHover: MarketHoverSetter,
) {
  chart.on("mousemove", (params) => onHover(marketAt(params)));
  chart.getZr().on("mousemove", (event) => {
    if (!event.target) onHover(null);
  });
  chart.on("globalout", () => onHover(null));
}
