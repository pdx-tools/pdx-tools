import { useMemo } from "react";
import { EChart } from "@/components/viz";
import type { EChartsOption } from "@/components/viz";
import type {
  GoodMarketBalanceCell,
  ScopedGoodSummary,
  ScopedMarketSummary,
} from "@/wasm/wasm_eu5";
import { formatExact } from "../../numberFormatting";
import { escapeEChartsHtml } from "@/components/viz/EChart";
import { chartInk, chartTooltip, divergingRamp } from "@/components/viz/echartsTheme";
import { goodNameHtml } from "../../components/icons/eu5IconHtml";
import {
  GOODS_AXIS_MARGIN,
  goodsAxisLabel,
  useGoodsAtlas,
} from "../../components/icons/goodsAxisLabel";
import { useEu5EntityChartClick } from "./useEntityChartClick";

const MARKETS_COLS = 20;

interface Props {
  goods: ScopedGoodSummary[];
  markets: ScopedMarketSummary[];
  cells: GoodMarketBalanceCell[];
}

export function GoodsMarketsHeatmap({ goods, markets, cells }: Props) {
  const atlas = useGoodsAtlas();
  const topGoods = useMemo(
    () => [...goods].sort((a, b) => a.good.name.localeCompare(b.good.name)),
    [goods],
  );

  const topMarkets = useMemo(
    () =>
      [...markets]
        .sort(
          (a, b) =>
            b.shortagePressure + b.surplusPressure - (a.shortagePressure + a.surplusPressure),
        )
        .slice(0, MARKETS_COLS),
    [markets],
  );

  const goodIndex = useMemo(() => new Map(topGoods.map((g, i) => [g.good.key, i])), [topGoods]);
  const marketIndex = useMemo(
    () => new Map(topMarkets.map((m, i) => [m.market.market.key, i])),
    [topMarkets],
  );

  const filteredCells = useMemo(() => {
    return cells.filter((c) => goodIndex.has(c.good.key) && marketIndex.has(c.market.market.key));
  }, [cells, goodIndex, marketIndex]);

  const maxAbs = useMemo(() => {
    let m = 0;
    for (const c of filteredCells) {
      const v = Math.abs(c.imbalanceValue);
      if (v > m) m = v;
    }
    return m > 0 ? m : 1;
  }, [filteredCells]);

  const seriesData = useMemo(
    () =>
      filteredCells.map((c) => {
        const x = marketIndex.get(c.market.market.key) ?? 0;
        const y = goodIndex.get(c.good.key) ?? 0;
        return [x, y, c.imbalanceValue];
      }),
    [filteredCells, goodIndex, marketIndex],
  );

  const marketLabels = useMemo(
    () => topMarkets.map((m) => m.market.market.name.replace(/ Market$/, "")),
    [topMarkets],
  );

  const option = useMemo((): EChartsOption => {
    return {
      grid: { left: GOODS_AXIS_MARGIN, right: 40, top: 20, bottom: 100 },
      xAxis: {
        type: "category",
        data: marketLabels,
        axisLabel: {
          rotate: 55,
          interval: 0,
          width: 90,
          overflow: "truncate",
        },
        splitArea: { show: true },
      },
      yAxis: {
        type: "category",
        data: topGoods.map((g) => g.good.name),
        inverse: true,
        axisLabel: goodsAxisLabel(
          atlas,
          topGoods.map((g) => g.good.key),
        ),
        splitArea: { show: true },
      },
      visualMap: {
        min: -maxAbs,
        max: maxAbs,
        show: true,
        orient: "horizontal",
        left: "center",
        bottom: 0,
        itemWidth: 12,
        itemHeight: 80,
        precision: 0,
        text: ["Surplus", "Shortage"],
        inRange: { color: [...divergingRamp] },
      },
      tooltip: {
        ...chartTooltip,
        position: "top",
        formatter: (params) => {
          if (Array.isArray(params)) return "";
          const idx = (params as { dataIndex?: number }).dataIndex;
          if (idx == null) return "";
          const c = filteredCells[idx];
          if (!c) return "";
          return [
            goodNameHtml(c.good),
            `<em>${escapeEChartsHtml(c.market.market.name)}</em>`,
            `Supply: ${formatExact(c.supply)}`,
            `Demand: ${formatExact(c.demand)}`,
            `Price: ${formatExact(c.price)}`,
            `Balance: ${formatExact(c.balanceRatio)}`,
            `Imbalance $: ${formatExact(c.imbalanceValue)}`,
          ].join("<br/>");
        },
      },
      series: [
        {
          type: "heatmap",
          data: seriesData,
          label: { show: false },
          emphasis: { itemStyle: { borderColor: chartInk.primary, borderWidth: 1 } },
          progressive: 1000,
          animation: false,
        },
      ],
    };
  }, [marketLabels, topGoods, filteredCells, seriesData, maxAbs, atlas]);

  const handleInit = useEu5EntityChartClick({
    kind: "market",
    backLabel: "Markets",
    getTarget: (params) => {
      const idx = params.dataIndex;
      const cell = idx == null ? null : filteredCells[idx];
      return cell
        ? {
            id: cell.market.market.key,
            anchorLocationIdx: cell.market.anchorLocationIdx,
            label: cell.market.market.name,
          }
        : null;
    },
  });

  if (topGoods.length === 0 || topMarkets.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-game-ink-500">
        Not enough scoped market data for a heatmap
      </p>
    );
  }

  const height = topGoods.length * 22 + 200;

  return (
    <EChart option={option} style={{ height: `${height}px`, width: "100%" }} onInit={handleInit} />
  );
}
