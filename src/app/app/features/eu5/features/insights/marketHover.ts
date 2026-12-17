import { useEffect, useEffectEvent } from "react";
import type * as echarts from "echarts/core";

/** Sets the hovered market, or none */
export type MarketHoverSetter = (market: number | null) => void;

/**
 * Reports the market under the pointer on a chart. A move over a mark names its
 * market, or none for a mark such as a median; blank space and leaving clear it.
 * Following each move, rather than enter and leave, keeps it right after a
 * resize or a redraw moves the dots.
 */
export function useChartHover(
  chart: echarts.ECharts | null,
  marketAt: (params: echarts.ECElementEvent) => number | null,
  onHover: MarketHoverSetter,
) {
  const move = useEffectEvent((params: echarts.ECElementEvent) => onHover(marketAt(params)));
  const clear = useEffectEvent(() => onHover(null));

  useEffect(() => {
    if (!chart) return;
    const zr = chart.getZr();
    const blank = (event: { target?: unknown }) => {
      if (!event.target) clear();
    };
    chart.on("mousemove", move);
    chart.on("globalout", clear);
    zr.on("mousemove", blank);
    return () => {
      // The `EChart` disposes its chart, and with it these listeners, before
      // the effects of its owner clean up.
      if (chart.isDisposed()) return;
      chart.off("mousemove", move);
      chart.off("globalout", clear);
      zr.off("mousemove", blank);
    };
  }, [chart]);
}
