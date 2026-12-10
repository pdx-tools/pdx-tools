import { useMemo, useState, useEffectEvent } from "react";
import { EChart } from "@/components/viz";
import type { EChartsOption } from "@/components/viz";
import type {
  MarketInsightData,
  MarketScopeSummary,
  ScopedGoodSummary,
  ScopedMarketSummary,
} from "@/wasm/wasm_eu5";
import { formatInt } from "@/lib/format";
import {
  formatExact,
  formatPercent,
  formatPercentTick,
  formatRate,
  formatTick,
} from "../../numberFormatting";
import { Figure } from "../../components/Figure";
import { escapeEChartsHtml } from "@/components/viz/EChart";
import {
  chartDataZoomSlider,
  dotRim,
  chartInk,
  chartText,
  chartTooltip,
  divergingPoles,
  neutralFill,
  neutralMark,
  selectionColor,
  seriesColor,
  yAxisName,
  labelHalo,
} from "@/components/viz/echartsTheme";
import { goodNameHtml } from "../../components/icons/eu5IconHtml";
import {
  GOODS_AXIS_MARGIN,
  goodsAxisLabel,
  useGoodsAtlas,
} from "../../components/icons/goodsAxisLabel";
import {
  GOODS_CELL_SIZE_32,
  goodsAtlasData,
  goodsAtlasUrl32,
  goodsDimensions32,
} from "../../components/icons/goods";
import { useEu5SelectionTrigger } from "../profiles/useEu5Trigger";
import { InsightReadout, InsightReadoutSkeleton, ReadoutFigure } from "../InsightReadout";
import { MarketProductionLocations } from "./MarketProductionLocations";
import { GoodsMarketsHeatmap } from "./GoodsMarketsHeatmap";
import {
  Eu5InsightEmptyState,
  Eu5InsightErrorState,
  Eu5InsightLoadingState,
} from "../Eu5InsightState";
import { useEu5EntityChartClick } from "./useEntityChartClick";
import { logAxis, logDomain, logPosition } from "./countryScatter";
import { logName, ResetZoom, SCATTER_GRID, useBoxZoom } from "./scatterZoom";
import { useEu5SaveDate, useEu5UserSelectionRevision } from "../../store/eu5Store";
import { EmptyNote, GameSegmented, GameTabs, SectionTitle, StatItem } from "../../components";
import { goodProfileEntry, usePanelNav } from "../profiles/PanelNavContext";
import type { MarketsView } from "../profiles/PanelNavContext";
import { MarketPeopleView } from "./MarketPeopleView";
import { MarketsProduction } from "./MarketsProduction";

const GOODS_BAR_CAP = 20;
const ARROW_WINDOW_MONTHS = 12;
const ARROW_DECAY = 0.95;
const ARROW_TOP_N = 5;
const ARROW_MAX_PCT = 10;
const ARROW_SCALE_FACTOR = 10;
const ARROW_MIN_SLOPE_PCT = 0.000001;

export type GoodsPriceTrajectoryInput = Pick<
  ScopedGoodSummary,
  "good" | "history" | "defaultMarketPrice" | "weightedPrice"
>;

export type GoodsPriceArrowDatum = {
  startX: number;
  endX: number;
  y: number;
  key: string;
  slopePct: number;
};

export function weightedSlope(
  history: number[],
  windowMonths = ARROW_WINDOW_MONTHS,
  decay = ARROW_DECAY,
): number {
  const values = history.slice(-windowMonths).filter((value) => Number.isFinite(value));
  if (values.length < 2) return 0;

  let sumW = 0;
  let sumWX = 0;
  let sumWY = 0;
  let sumWXX = 0;
  let sumWXY = 0;

  for (let i = 0; i < values.length; i++) {
    const x = i;
    const y = values[i];
    const age = values.length - 1 - i;
    const w = decay ** age;
    sumW += w;
    sumWX += w * x;
    sumWY += w * y;
    sumWXX += w * x * x;
    sumWXY += w * x * y;
  }

  const denominator = sumWXX - (sumWX * sumWX) / sumW;
  if (Math.abs(denominator) < Number.EPSILON) return 0;
  return (sumWXY - (sumWX * sumWY) / sumW) / denominator;
}

export function selectGoodsPriceTrajectoryKeys(
  goods: GoodsPriceTrajectoryInput[],
  topN = ARROW_TOP_N,
): Set<string> {
  const candidates = goods
    .map((g) => {
      const base = g.defaultMarketPrice;
      if (base == null || base <= 0 || g.history.length < 2) return null;
      const slopePct = (weightedSlope(g.history) / base) * 100;
      if (!Number.isFinite(slopePct) || Math.abs(slopePct) <= ARROW_MIN_SLOPE_PCT) return null;
      return { key: g.good.key, slopePct };
    })
    .filter((entry): entry is { key: string; slopePct: number } => entry != null);

  const rising = candidates
    .filter((entry) => entry.slopePct > 0)
    .sort((a, b) => b.slopePct - a.slopePct)
    .slice(0, topN);
  const falling = candidates
    .filter((entry) => entry.slopePct < 0)
    .sort((a, b) => a.slopePct - b.slopePct)
    .slice(0, topN);

  return new Set([...rising, ...falling].map((entry) => entry.key));
}

function goodsPriceTrajectoryPct(good: GoodsPriceTrajectoryInput): number | undefined {
  const base = good.defaultMarketPrice;
  if (base == null || base <= 0 || good.history.length < 2) return undefined;
  const slopePct = (weightedSlope(good.history) / base) * 100;
  if (!Number.isFinite(slopePct) || Math.abs(slopePct) <= ARROW_MIN_SLOPE_PCT) return undefined;
  return slopePct;
}

export function buildGoodsPriceArrowData(
  goods: GoodsPriceTrajectoryInput[],
): GoodsPriceArrowDatum[] {
  const selectedKeys = selectGoodsPriceTrajectoryKeys(goods);

  return goods.flatMap((g) => {
    const base = g.defaultMarketPrice;
    if (base == null || base <= 0 || !selectedKeys.has(g.good.key)) return [];
    const slopePct = goodsPriceTrajectoryPct(g);
    if (slopePct == null) return [];
    const startX = ((g.weightedPrice - base) / base) * 100;
    const arrowLengthPct = Math.min(Math.abs(slopePct) * ARROW_SCALE_FACTOR, ARROW_MAX_PCT);
    return [
      {
        startX,
        endX: startX + (slopePct > 0 ? arrowLengthPct : -arrowLengthPct),
        y: g.weightedPrice,
        key: g.good.key,
        slopePct,
      },
    ];
  });
}

function MarketsGoodsHeader({ data }: { data?: MarketScopeSummary }) {
  if (!data) return <InsightReadoutSkeleton />;

  // Every chart below is about shortage, so the ledger gives it a scale:
  // the demand it fails, the access that explains it, and the market count,
  // which shifts over a campaign.
  return (
    <InsightReadout
      figure={<Figure value={data.marketValue} prefix="$" />}
      unit="market value of goods bought last month"
    >
      <ReadoutFigure
        value={<Figure value={data.shortageValue} prefix="$" />}
        label={
          <>
            shortage, <Figure value={data.unmetDemandShare} form="percent" /> of demand unmet
          </>
        }
      />
      <ReadoutFigure
        value={<Figure value={data.avgMarketAccess} form="percent" />}
        label="market access"
      />
      <ReadoutFigure value={<Figure value={data.marketCount} form="count" />} label="markets" />
    </InsightReadout>
  );
}

function MarketsPopulationHeader({ data }: { data?: MarketScopeSummary }) {
  if (!data) return <InsightReadoutSkeleton />;

  return (
    <InsightReadout figure={<Figure value={data.population} form="count" />} unit="people">
      <ReadoutFigure value={<Figure value={data.marketValue} prefix="$" />} label="market value" />
      <ReadoutFigure value={<Figure value={data.marketCount} form="count" />} label="markets" />
    </InsightReadout>
  );
}

const TAB_CONTENT = "flex min-h-0 flex-1 basis-0 flex-col gap-4 overflow-y-auto px-4 py-4";

export function MarketsInsight() {
  const insightQuery = useEu5SelectionTrigger((engine) => engine.queries.getMarketInsight());
  const { marketsView, setMarketsView } = usePanelNav();
  const data = insightQuery.data;
  const state = insightQuery.error ? (
    <Eu5InsightErrorState error={insightQuery.error} />
  ) : insightQuery.loading && !data ? (
    <Eu5InsightLoadingState />
  ) : !data ? (
    <Eu5InsightEmptyState title="No market data in the selected scope." />
  ) : null;

  // The tab row stays put while the tab's content scrolls under it, as in the profiles.
  return (
    <div className="flex h-full flex-col">
      <GameTabs
        value={marketsView}
        onValueChange={(value) => setMarketsView(value as MarketsView)}
        className="flex min-h-0 flex-1 flex-col"
      >
        <GameTabs.List aria-label="Markets view" className="shrink-0 px-2">
          <GameTabs.Trigger value="goods">Supply &amp; demand</GameTabs.Trigger>
          <GameTabs.Trigger value="production">Production</GameTabs.Trigger>
          <GameTabs.Trigger value="population">Population</GameTabs.Trigger>
        </GameTabs.List>
        <GameTabs.Content value="goods" className={TAB_CONTENT}>
          <MarketsGoodsHeader data={data?.scope} />
          {state ?? (data && <MarketGoodsView data={data} />)}
        </GameTabs.Content>
        <GameTabs.Content value="population" className={TAB_CONTENT}>
          <MarketsPopulationHeader data={data?.scope} />
          {state ??
            (data && data.scope.marketCount > 0 ? (
              <MarketPeopleView data={data} />
            ) : (
              <Eu5InsightEmptyState title="No market data in the selected scope." />
            ))}
        </GameTabs.Content>
        <GameTabs.Content value="production" className={TAB_CONTENT}>
          {marketsView === "production" && <MarketsProduction />}
        </GameTabs.Content>
      </GameTabs>
    </div>
  );
}

function MarketGoodsView({ data }: { data: MarketInsightData }) {
  const { goods, markets, goodMarketCells: cells, topProductionLocations: topProduction } = data;
  const nav = usePanelNav();
  return (
    <>
      {goods.length > 0 && (
        <section>
          <SectionTitle>Shortage and surplus by good</SectionTitle>
          <GoodsPressureChart
            goods={goods}
            onGoodOpen={(good) =>
              nav.pushMany(
                [goodProfileEntry(good.good)],
                nav.stack.length === 0 ? "Markets · Supply & demand" : undefined,
              )
            }
          />
        </section>
      )}

      {markets.length >= 2 && (
        <section>
          <SectionTitle>Shortage vs market value by market</SectionTitle>
          <MarketsStressChart markets={markets} />
        </section>
      )}

      {goods.length >= 2 && markets.length >= 2 && cells.length > 0 && (
        <section>
          <SectionTitle>Supply balance by good and market</SectionTitle>
          <GoodsMarketsHeatmap goods={goods} markets={markets} cells={cells} />
        </section>
      )}

      {topProduction.length > 0 && (
        <section>
          <SectionTitle>Top RGO locations</SectionTitle>
          <MarketProductionLocations locations={topProduction} />
        </section>
      )}

      {goods.length === 0 && markets.length === 0 && (
        <Eu5InsightEmptyState title="No market data in the selected scope." />
      )}
    </>
  );
}

type GoodBarDatum = ScopedGoodSummary & {
  shortageBar: number;
  surplusBar: number;
};

export type GoodsPressureMetric = "units" | "value";

function goodTooltip(d: ScopedGoodSummary): string {
  return [
    goodNameHtml(d.good),
    `Supply: ${formatExact(d.supply)}`,
    `Demand: ${formatExact(d.demand)}`,
    `Total Taken: ${formatExact(d.totalTaken)}`,
    `Price (weighted): ${formatExact(d.weightedPrice)}`,
    `Shortage: ${formatExact(d.shortage)} ($${formatExact(d.shortageValue)})`,
    `Surplus: ${formatExact(d.surplus)} ($${formatExact(d.surplusValue)})`,
    `Balance Ratio: ${formatExact(d.balanceRatio)}`,
    `Stockpile: ${formatExact(d.stockpile)}`,
    `Markets: ${formatInt(d.marketCount)}`,
    `Producing locations: ${formatInt(d.producingLocationCount)}`,
  ].join("<br/>");
}

export function GoodsPressureChart({
  goods,
  selectedGoodKey,
  onGoodSelect,
  onGoodOpen,
  metric: controlledMetric,
  onMetricChange,
}: {
  goods: ScopedGoodSummary[];
  selectedGoodKey?: string;
  /** A click on a bar */
  onGoodSelect?: (good: ScopedGoodSummary) => void;
  /** A click on a good's name */
  onGoodOpen?: (good: ScopedGoodSummary) => void;
  metric?: GoodsPressureMetric;
  onMetricChange?: (metric: GoodsPressureMetric) => void;
}) {
  const [internalMetric, setInternalMetric] = useState<GoodsPressureMetric>("value");
  const metric = controlledMetric ?? internalMetric;
  const setMetric = (m: GoodsPressureMetric) => {
    setInternalMetric(m);
    onMetricChange?.(m);
  };
  const isValueMetric = metric === "value";
  const atlas = useGoodsAtlas();

  const sorted = useMemo((): GoodBarDatum[] => {
    const top = [...goods]
      .sort((a, b) => {
        const ai = Math.max(
          isValueMetric ? a.shortageValue : a.shortage,
          isValueMetric ? a.surplusValue : a.surplus,
        );
        const bi = Math.max(
          isValueMetric ? b.shortageValue : b.shortage,
          isValueMetric ? b.surplusValue : b.surplus,
        );
        return bi - ai;
      })
      .slice(0, GOODS_BAR_CAP);
    return top.map((g) => ({
      ...g,
      shortageBar: isValueMetric ? g.shortageValue : g.shortage,
      surplusBar: -(isValueMetric ? g.surplusValue : g.surplus),
    }));
  }, [goods, isValueMetric]);

  const hasImbalance = sorted.some((d) =>
    isValueMetric ? d.shortageValue > 0 || d.surplusValue > 0 : d.shortage > 0 || d.surplus > 0,
  );

  // Whether a name opens its good shapes the chart; the click itself is an event
  const namesOpen = onGoodOpen !== undefined;
  const option = useMemo((): EChartsOption => {
    const metricLabel = isValueMetric ? "value" : "units";

    // Label each populated side at zero, where surplus and shortage diverge.
    const hasSurplus = sorted.some((d) => d.surplusBar < 0);
    const hasShortage = sorted.some((d) => d.shortageBar > 0);

    const pivotLabel = (text: string, swatch: string, side: "left" | "right") => ({
      xAxis: 0,
      // The zero line is brighter than the grid lines, because both sides start at it.
      lineStyle: { color: chartInk.muted, width: 1, type: "solid" as const },
      label: {
        show: true,
        position: "start" as const,
        distance: 8,
        align: side === "left" ? ("right" as const) : ("left" as const),
        verticalAlign: "bottom" as const,
        offset: [side === "left" ? -5 : 5, 0] as [number, number],
        ...chartText,
        formatter: text,
        rich: { sw: { backgroundColor: swatch, width: 7, height: 7, borderRadius: 2 } },
      },
    });

    return {
      dataset: {
        source: sorted.map((g) => ({
          id: g.good.key,
          goodName: g.good.name,
          shortageBar: g.shortageBar,
          surplusBar: g.surplusBar,
        })),
        dimensions: ["id", "goodName", "shortageBar", "surplusBar"],
      },
      grid: {
        left: GOODS_AXIS_MARGIN,
        right: 20,
        top: 30,
        bottom: 24,
      },
      xAxis: {
        type: "value",
        axisLabel: {
          // Surplus is negated only to place it left of zero.
          formatter: (value: number) => formatTick(Math.abs(value)),
        },
      },
      yAxis: {
        type: "category",
        inverse: true,
        triggerEvent: namesOpen,
        axisLabel: goodsAxisLabel(
          atlas,
          sorted.map((g) => g.good.key),
        ),
      },
      tooltip: {
        ...chartTooltip,
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (params) => {
          const arr = Array.isArray(params) ? params : [params];
          const first = arr[0];
          if (!first) return "";
          const dataIndex = (first as { dataIndex?: number }).dataIndex;
          if (dataIndex == null) return "";
          const d = sorted[dataIndex];
          if (!d) return "";
          return goodTooltip(d);
        },
      },
      series: [
        {
          name: `Surplus ${metricLabel}`,
          type: "bar",
          stack: "balance",
          encode: { x: "surplusBar", y: "goodName", itemId: "id" },
          // ECharts needs a series color to render the mark-line swatch.
          color: divergingPoles.cool,
          itemStyle: {
            color: (params) => {
              const d = sorted[params.dataIndex];
              if (d?.good.key === selectedGoodKey) return selectionColor;
              return divergingPoles.cool;
            },
          },
          emphasis: { focus: "series" },
          markLine: {
            silent: true,
            symbol: "none",
            animation: false,
            emphasis: { disabled: true },
            data: [
              ...(hasSurplus
                ? [pivotLabel(`{sw|}  ← Surplus ${metricLabel}`, divergingPoles.cool, "left")]
                : []),
              ...(hasShortage
                ? [pivotLabel(`{sw|}  Shortage ${metricLabel} →`, divergingPoles.warm, "right")]
                : []),
            ],
          },
        },
        {
          name: `Shortage ${metricLabel}`,
          type: "bar",
          stack: "balance",
          encode: { x: "shortageBar", y: "goodName", itemId: "id" },
          color: divergingPoles.warm,
          itemStyle: {
            color: (params) => {
              const d = sorted[params.dataIndex];
              if (d?.good.key === selectedGoodKey) return selectionColor;
              return divergingPoles.warm;
            },
          },
          emphasis: { focus: "series" },
        },
      ],
    };
  }, [sorted, isValueMetric, selectedGoodKey, atlas, namesOpen]);

  if (!hasImbalance) {
    return (
      <p className="py-6 text-center text-sm text-game-ink-500">
        No good imbalances in the selected scope
      </p>
    );
  }

  const handleBarClick = (params: { dataIndex?: number }) => {
    if (!onGoodSelect) return;
    const dataIndex = params.dataIndex;
    if (dataIndex == null) return;
    const good = sorted[dataIndex];
    if (good) onGoodSelect(good);
  };

  const handlePressureClick = useEffectEvent(
    (params: { componentType?: string; dataIndex?: number; value?: unknown }) => {
      if (params.componentType === "yAxis") {
        const good = sorted.find((g) => g.good.name === params.value);
        if (good) onGoodOpen?.(good);
        return;
      }
      handleBarClick(params);
    },
  );

  const height = sorted.length * 20 + 60;
  return (
    <div className="flex flex-col gap-2">
      {controlledMetric == null && (
        <div className="flex flex-wrap items-center gap-3">
          <GameSegmented
            value={metric}
            onValueChange={(value) => setMetric(value as GoodsPressureMetric)}
            aria-label="Goods pressure metric comparison"
          >
            <GameSegmented.Item value="value">Value</GameSegmented.Item>
            <GameSegmented.Item value="units">Units</GameSegmented.Item>
          </GameSegmented>
        </div>
      )}
      <EChart
        option={option}
        style={{ height: `${height}px`, width: "100%" }}
        onInit={
          onGoodSelect || onGoodOpen
            ? (chart) => {
                chart.on("click", handlePressureClick);
              }
            : undefined
        }
      />
    </div>
  );
}

type GoodBreakdownEntry = ScopedGoodSummary["suppliedBreakdown"][number];

const formatVsBase = (ratio: number) => `${ratio > 0 ? "+" : ""}${formatPercent(ratio)}`;

export function MarketGoodDetail({ good }: { good: ScopedGoodSummary }) {
  const shortage = Math.max(0, good.demand - good.totalTaken);
  const demandCoverage = good.demand > 0 ? good.stockpile / good.demand : 0;
  const shortfallCoverage = shortage > 0 ? good.stockpile / shortage : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatItem boxed label="Price" value={<Figure value={good.weightedPrice} prefix="$" />} />
        <StatItem boxed label="Supply" value={<Figure value={good.supply} />} />
        <StatItem boxed label="Demand" value={<Figure value={good.demand} />} />
        <StatItem boxed label="Taken" value={<Figure value={good.totalTaken} />} />
        <StatItem boxed label="Stockpile" value={<Figure value={good.stockpile} />} />
        <StatItem
          boxed
          label="Demand Cover"
          value={<Figure value={demandCoverage} suffix=" mo" />}
        />
        <StatItem
          boxed
          label="Shortfall Cover"
          value={
            shortfallCoverage == null ? (
              "No shortfall"
            ) : (
              <Figure value={shortfallCoverage} suffix=" mo" />
            )
          }
        />
        <StatItem boxed label="Impact" value={<Figure value={good.impact} />} />
      </div>

      <section>
        <SectionTitle>{good.good.name} supply and demand flow</SectionTitle>
        <MarketGoodSankey good={good} />
      </section>

      <section>
        <SectionTitle>Demand fulfillment by category</SectionTitle>
        <MarketGoodFulfillmentChart good={good} />
      </section>

      <section>
        <SectionTitle>Price history</SectionTitle>
        <MarketGoodPriceHistoryChart good={good} />
      </section>
    </div>
  );
}

function MarketGoodSankey({ good }: { good: ScopedGoodSummary }) {
  const option = useMemo((): EChartsOption => buildMarketGoodSankeyOption(good), [good]);
  const hasFlow =
    good.suppliedBreakdown.length > 0 ||
    good.takenBreakdown.length > 0 ||
    good.demandedBreakdown.length > 0;

  if (!hasFlow) {
    return <EmptyNote>No category breakdown is available for this good.</EmptyNote>;
  }

  return <EChart option={option} style={{ height: "360px", width: "100%" }} />;
}

function buildMarketGoodSankeyOption(good: ScopedGoodSummary): EChartsOption {
  const sourcePrefix = "source:";
  const sinkPrefix = "sink:";
  const goodNode = `good:${good.good.name}`;
  const nodes = new Map<string, { name: string; itemStyle?: { color: string } }>();
  const links: { source: string; target: string; value: number }[] = [];
  const addNode = (name: string, color?: string) => {
    nodes.set(name, color ? { name, itemStyle: { color } } : { name });
  };

  addNode(goodNode, chartInk.muted);

  for (const entry of positiveEntries(good.suppliedBreakdown)) {
    const node = `${sourcePrefix}${entry.category}`;
    addNode(node, seriesColor(0));
    links.push({ source: node, target: goodNode, value: entry.amount });
  }

  for (const entry of positiveEntries(good.takenBreakdown)) {
    const node = `${sinkPrefix}${entry.category}`;
    addNode(node, seriesColor(1));
    links.push({ source: goodNode, target: node, value: entry.amount });
  }

  const takenByCategory = new Map(
    good.takenBreakdown.map((entry) => [entry.category, entry.amount]),
  );
  for (const entry of positiveEntries(good.demandedBreakdown)) {
    const unmet = Math.max(0, entry.amount - (takenByCategory.get(entry.category) ?? 0));
    if (unmet <= 0.000001) continue;
    const node = `${sinkPrefix}${entry.category} unmet`;
    addNode(node, divergingPoles.warm);
    links.push({ source: goodNode, target: node, value: unmet });
  }

  const surplus = Math.max(0, good.supply - good.totalTaken);
  if (surplus > 0.000001) {
    const node = `${sinkPrefix}Surplus`;
    addNode(node, divergingPoles.cool);
    links.push({ source: goodNode, target: node, value: surplus });
  }

  return {
    tooltip: {
      ...chartTooltip,
      trigger: "item",
      triggerOn: "mousemove",
      formatter: (params: unknown) => {
        const p = params as {
          name?: string;
          value?: number;
          data?: { source?: string; target?: string; value?: number };
        };
        if (p.data?.source != null) {
          return `${formatSankeyLabel(p.data.source)} -> ${formatSankeyLabel(p.data.target)}: ${formatExact(p.data.value ?? 0)}`;
        }
        return `${formatSankeyLabel(p.name)}: ${formatExact(p.value ?? 0)}`;
      },
    },
    series: [
      {
        type: "sankey",
        emphasis: { focus: "adjacency" },
        nodeAlign: "left",
        nodeGap: 10,
        label: {
          formatter: (params: unknown) => formatSankeyLabel((params as { name: string }).name),
          ...chartText,
          backgroundColor: chartTooltip.backgroundColor,
          padding: [2, 5],
          borderRadius: 3,
        },
        data: [...nodes.values()],
        links,
      },
    ],
  };
}

function MarketGoodFulfillmentChart({ good }: { good: ScopedGoodSummary }) {
  const rows = useMemo(() => {
    const demanded = new Map(good.demandedBreakdown.map((entry) => [entry.category, entry.amount]));
    const taken = new Map(good.takenBreakdown.map((entry) => [entry.category, entry.amount]));
    const categories = [...new Set([...demanded.keys(), ...taken.keys()])];
    return categories
      .map((category) => ({
        category,
        demanded: demanded.get(category) ?? 0,
        taken: taken.get(category) ?? 0,
      }))
      .sort((a, b) => Math.max(b.demanded, b.taken) - Math.max(a.demanded, a.taken));
  }, [good]);

  const option = useMemo((): EChartsOption => {
    return {
      dataset: {
        source: rows,
        dimensions: ["category", "demanded", "taken"],
      },
      grid: { left: 110, right: 20, top: 20, bottom: 30 },
      xAxis: {
        type: "value",
        min: 0,
      },
      yAxis: {
        type: "category",
        inverse: true,
        axisLabel: { width: 100 },
      },
      tooltip: {
        ...chartTooltip,
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (params) => {
          const arr = Array.isArray(params) ? params : [params];
          const dataIndex = arr[0]?.dataIndex;
          if (dataIndex == null) return "";
          const row = rows[dataIndex];
          if (!row) return "";
          const unmet = Math.max(0, row.demanded - row.taken);
          return [
            `<strong>${escapeEChartsHtml(row.category)}</strong>`,
            `Demanded: ${formatExact(row.demanded)}`,
            `Taken: ${formatExact(row.taken)}`,
            `Unmet: ${formatExact(unmet)}`,
          ].join("<br/>");
        },
      },
      series: [
        {
          name: "Demanded",
          type: "bar",
          encode: { x: "demanded", y: "category", itemId: "category" },
          itemStyle: { color: seriesColor(0), opacity: 0.65 },
        },
        {
          name: "Taken",
          type: "bar",
          encode: { x: "taken", y: "category", itemId: "category" },
          itemStyle: { color: seriesColor(1), opacity: 0.8 },
        },
      ],
    };
  }, [rows]);

  if (rows.length === 0) {
    return <EmptyNote>No demand fulfillment breakdown is available for this good.</EmptyNote>;
  }

  return <EChart option={option} style={{ height: `${rows.length * 34 + 70}px`, width: "100%" }} />;
}

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function monthOffsetToDate(baseYear: number, baseMonth: number, offset: number): string {
  const totalMonths = baseYear * 12 + (baseMonth - 1) + offset;
  const year = Math.floor(totalMonths / 12);
  const month = ((totalMonths % 12) + 12) % 12;
  return `${year} ${MONTH_NAMES[month]}`;
}

function MarketGoodPriceHistoryChart({ good }: { good: ScopedGoodSummary }) {
  const saveDate = useEu5SaveDate();
  const data = useMemo(
    () => good.history.map((price, index) => [index - good.history.length + 1, price]),
    [good],
  );

  const option = useMemo((): EChartsOption => {
    const baseYear = saveDate?.year ?? 0;
    const baseMonth = saveDate?.month ?? 1;
    const prices = good.history;
    const priceMax = Math.max(...prices);
    const priceMin = Math.min(...prices);
    const base = good.defaultMarketPrice;
    const r = (v: number) => Math.round(v * 1000) / 1000;
    const yMin = base != null ? Math.min(r(base * 0.5), priceMin * 0.95) : 0;
    const yMax = base != null ? Math.max(priceMax, r(1.3 * base)) : priceMax * 1.05;

    // Secondary axis: % deviation from base price, aligned to primary axis.
    // pct = (price - base) / base * 100  →  price = base * (1 + pct/100)
    const pctMin = base != null ? ((yMin - base) / base) * 100 : undefined;
    const pctMax = base != null ? ((yMax - base) / base) * 100 : undefined;

    const hasPct = base != null;
    const pctRange = hasPct && pctMin != null && pctMax != null ? pctMax - pctMin : 60;
    const rightGap = hasPct ? 60 : 20;
    const showZoom = data.length > 40;

    return {
      grid: { left: 60, right: rightGap, top: 32, bottom: showZoom ? 68 : 50 },
      xAxis: {
        type: "value",
        name: "Date",
        nameLocation: "middle",
        nameGap: 34,
        axisLabel: {
          formatter: (value: number) => monthOffsetToDate(baseYear, baseMonth, value),
          rotate: 30,
        },
      },
      yAxis: [
        {
          type: "value",
          ...yAxisName("Price"),
          min: yMin,
          max: yMax,
        },
        ...(hasPct
          ? [
              {
                type: "value" as const,
                ...yAxisName("% vs base", "right"),
                axisLabel: {
                  formatter: (v: number) =>
                    Math.abs(v) <= pctRange * 0.6 ? `${formatPercentTick(v / 100)}` : "",
                },
                splitLine: { show: false },
                min: pctMin,
                max: pctMax,
              },
            ]
          : []),
      ],
      tooltip: {
        ...chartTooltip,
        trigger: "axis",
        formatter: (params) => {
          const arr = Array.isArray(params) ? params : [params];
          const value = arr[0]?.value;
          if (!Array.isArray(value)) return "";
          const offset = Number(value[0]);
          const price = Number(value[1]);
          const dateLabel = monthOffsetToDate(baseYear, baseMonth, offset);
          const pctLine =
            base != null ? `<br/>vs base: ${formatVsBase((price - base) / base)}` : "";
          return `<strong>${dateLabel}</strong><br/>Price: ${formatExact(price)}${pctLine}`;
        },
      },
      dataZoom: showZoom
        ? [
            { type: "inside", xAxisIndex: 0 },
            { ...chartDataZoomSlider, type: "slider", xAxisIndex: 0, bottom: 0, height: 18 },
          ]
        : undefined,
      series: [
        {
          type: "line",
          data,
          yAxisIndex: 0,
          symbol: "none",
          smooth: true,
          lineStyle: { color: neutralMark, width: 2 },
          areaStyle: { color: neutralFill },
          ...(base != null
            ? {
                markLine: {
                  silent: true,
                  symbol: "none",
                  animation: false,
                  data: [{ yAxis: base }],
                  label: {
                    // Avoid the right-side percentage axis.
                    position: "insideStartTop" as const,
                    distance: 2,
                    ...chartText,
                    formatter: `Base: ${formatExact(base)}`,
                  },
                  lineStyle: {
                    type: "dashed" as const,
                    color: chartInk.muted,
                    width: 1,
                  },
                },
              }
            : {}),
        },
      ],
    };
  }, [data, saveDate, good.defaultMarketPrice, good.history]);

  if (data.length < 2) {
    return <EmptyNote>No price history is available for this good.</EmptyNote>;
  }

  return <EChart option={option} style={{ height: "300px", width: "100%" }} />;
}

function positiveEntries(entries: GoodBreakdownEntry[]): GoodBreakdownEntry[] {
  return entries.filter((entry) => entry.amount > 0);
}

function formatSankeyLabel(value?: string): string {
  return (value ?? "").replace(/^(source|sink|good):/, "");
}

export function GoodsPriceVsBaseChart({
  goods,
  selectedGoodKey,
  onGoodSelect,
}: {
  goods: ScopedGoodSummary[];
  selectedGoodKey?: string;
  onGoodSelect?: (good: ScopedGoodSummary) => void;
}) {
  const [hoveredGoodKey, setHoveredGoodKey] = useState<string | undefined>(undefined);

  const filtered = useMemo(
    () =>
      goods.filter(
        (g): g is ScopedGoodSummary & { defaultMarketPrice: number } =>
          (g.supply > 0 || g.demand > 0) && g.defaultMarketPrice != null && g.weightedPrice > 0,
      ),
    [goods],
  );

  const option = useMemo((): EChartsOption => {
    const arrowColor = chartInk.muted;
    const topMoverKeys = selectGoodsPriceTrajectoryKeys(filtered);
    const data = filtered.map((g) => {
      const isTopMover = topMoverKeys.has(g.good.key);
      return {
        id: g.good.key,
        value: [
          ((g.weightedPrice - g.defaultMarketPrice) / g.defaultMarketPrice) * 100,
          g.weightedPrice,
        ] as [number, number],
        key: g.good.key,
        name: g.good.name,
        color: g.good.colorHex,
        base: g.defaultMarketPrice,
        trajectoryPct: goodsPriceTrajectoryPct(g),
        isTopMover,
        itemStyle: {
          color: g.good.colorHex || seriesColor(0),
          opacity: isTopMover ? 0.85 : 0.35,
        },
      };
    });
    const arrowData = buildGoodsPriceArrowData(filtered);
    const series: EChartsOption["series"] = [
      {
        id: "goods-price-arrows",
        type: "custom",
        silent: true,
        z: 5,
        data: arrowData,
        renderItem: (params, api) => {
          const { dataIndex } = params;
          const d = arrowData[dataIndex];
          if (!d) return null;

          const startPt = api.coord([d.startX, d.y]);
          const endPt = api.coord([d.endX, d.y]);
          const direction = d.endX >= d.startX ? 1 : -1;
          const symbolRadius = d.key === selectedGoodKey ? 7 : 4;
          const headLength = 8;
          const headHalfHeight = 4;
          const lineStartX = startPt[0] + direction * symbolRadius;
          const headBaseX = endPt[0] - direction * headLength;
          const hasLineBody = direction * (headBaseX - lineStartX) > 0;
          const line = {
            type: "line" as const,
            shape: {
              x1: lineStartX,
              y1: startPt[1],
              x2: headBaseX,
              y2: endPt[1],
            },
            style: {
              stroke: arrowColor,
              lineWidth: 1.5,
              opacity: 0.9,
            },
          };

          return {
            type: "group",
            children: [
              ...(hasLineBody ? [line] : []),
              {
                type: "polygon" as const,
                shape: {
                  points: [
                    [endPt[0], endPt[1]],
                    [headBaseX, endPt[1] - headHalfHeight],
                    [headBaseX, endPt[1] + headHalfHeight],
                  ],
                },
                style: {
                  fill: arrowColor,
                  opacity: 0.9,
                },
              },
            ],
          };
        },
      },
      {
        id: "goods-price-vs-base",
        type: "custom" as const,
        selectedMode: false,
        data,
        markLine: {
          silent: true,
          symbol: "none",
          animation: false,
          data: [{ xAxis: 0 }],
          lineStyle: { type: "dashed", color: chartInk.muted, width: 1 },
          label: { show: false },
        },
        renderItem: (params, api) => {
          const { dataIndex } = params;
          const d = data[dataIndex];
          if (!d) return undefined;

          const point = api.coord(d.value);
          const ICON_SIZE = 16;
          const half = ICON_SIZE / 2;
          const x = point[0] - half;
          const y = point[1] - half;
          const isSelected = d.key === selectedGoodKey;
          const highlightColor = (d.color as string | undefined) || selectionColor;

          let atlasIndex = goodsAtlasData[d.key];
          if (atlasIndex === undefined) atlasIndex = goodsAtlasData["_default"];

          const SCALE = ICON_SIZE / GOODS_CELL_SIZE_32;
          const atlasTotalW = goodsDimensions32.cols * ICON_SIZE;
          const atlasTotalH = goodsDimensions32.rows * ICON_SIZE;

          const iconOpacity = isSelected || d.isTopMover || d.key === hoveredGoodKey ? 1 : 0.35;

          const makeIconEl = () => {
            if (atlasIndex !== undefined) {
              const { row, col } = goodsDimensions32.coordinates(atlasIndex);
              const spriteX = col * GOODS_CELL_SIZE_32 * SCALE;
              const spriteY = row * GOODS_CELL_SIZE_32 * SCALE;
              return {
                type: "group" as const,
                name: d.key,
                x,
                y,
                clipPath: {
                  type: "rect" as const,
                  shape: { x: 0, y: 0, width: ICON_SIZE, height: ICON_SIZE },
                },
                children: [
                  {
                    type: "image" as const,
                    style: {
                      image: goodsAtlasUrl32,
                      x: -spriteX,
                      y: -spriteY,
                      width: atlasTotalW,
                      height: atlasTotalH,
                      opacity: iconOpacity,
                    },
                  },
                ],
              };
            }
            return {
              type: "circle" as const,
              shape: { cx: point[0], cy: point[1], r: half },
              style: { fill: d.itemStyle.color, opacity: iconOpacity },
            };
          };

          return {
            type: "group" as const,
            children: [
              {
                type: "rect" as const,
                shape: { x: x - 4, y: y - 4, width: ICON_SIZE + 8, height: ICON_SIZE + 8, r: 4 },
                style: {
                  fill: "none",
                  stroke: highlightColor,
                  lineWidth: 2,
                  opacity: isSelected ? 1 : 0,
                  shadowBlur: isSelected ? 8 : 0,
                  shadowColor: highlightColor,
                },
              },
              makeIconEl(),
            ],
          };
        },
      },
    ];

    return {
      grid: { left: 56, right: 20, top: 32, bottom: 50 },
      xAxis: {
        type: "value",
        name: "% vs Base Price",
        nameLocation: "middle",
        nameGap: 34,
        axisLabel: {
          formatter: (v: number) => `${v > 0 ? "+" : ""}${formatPercentTick(v / 100)}`,
        },
      },
      yAxis: {
        type: "value",
        ...yAxisName("Current Price"),
        min: 0,
      },
      tooltip: {
        ...chartTooltip,
        trigger: "item",
        formatter: (params) => {
          if (Array.isArray(params)) return "";
          const d = params.data as (typeof data)[number];
          const trajectory =
            d.trajectoryPct == null ? undefined : `${formatRate(d.trajectoryPct / 100)} base/mo`;
          return [
            goodNameHtml(d),
            `Current Price: ${formatExact(d.value[1])}`,
            `Base Price: ${formatExact(d.base)}`,
            `vs Base: ${formatVsBase(d.value[0] / 100)}`,
            ...(trajectory == null ? [] : [`Trajectory: ${trajectory}`]),
          ].join("<br/>");
        },
      },
      series,
    };
  }, [filtered, selectedGoodKey, hoveredGoodKey]);

  if (filtered.length === 0) {
    return <EmptyNote>No goods with base price data in the selected scope.</EmptyNote>;
  }

  const handlePriceMouseover = useEffectEvent((params: { dataIndex?: number }) => {
    const good = filtered[params.dataIndex ?? -1];
    if (good) setHoveredGoodKey(good.good.key);
  });

  const handlePriceClick = useEffectEvent((params: { dataIndex?: number }) => {
    const good = filtered[params.dataIndex ?? -1];
    if (good) onGoodSelect?.(good);
  });

  return (
    <EChart
      option={option}
      style={{ height: "320px", width: "100%" }}
      onInit={(chart) => {
        chart.on("mouseover", handlePriceMouseover);
        chart.on("mouseout", () => setHoveredGoodKey(undefined));
        if (onGoodSelect) {
          chart.on("click", handlePriceClick);
        }
      }}
    />
  );
}

function marketTooltip(d: ScopedMarketSummary): string {
  return [
    `<strong>${escapeEChartsHtml(d.market.market.name)}</strong>`,
    `Market Value: ${formatExact(d.marketValue)}`,
    `Shortage $: ${formatExact(d.shortagePressure)}`,
    `Surplus $: ${formatExact(d.surplusPressure)}`,
    `Total Taken: ${formatExact(d.totalTaken)}`,
    `Goods: ${formatInt(d.goodCount)}`,
    `Scoped Locations: ${formatInt(d.scopedLocationCount)}`,
    `Member Countries: ${formatInt(d.memberCountryCount)}`,
    `Avg Access: ${formatPercent(d.avgMarketAccess)}`,
  ].join("<br/>");
}

function MarketsStressChart({ markets }: { markets: ScopedMarketSummary[] }) {
  const topMarkets = useMemo(
    () =>
      new Set(
        [...markets]
          .sort((a, b) => b.marketValue - a.marketValue)
          .slice(0, 8)
          .map((m) => m.market.market.key),
      ),
    [markets],
  );

  const maxTaken = useMemo(() => Math.max(1, ...markets.map((m) => m.totalTaken)), [markets]);
  const domain = useMemo(() => logDomain(markets.map((m) => m.marketValue)), [markets]);

  const option = useMemo((): EChartsOption => {
    return {
      grid: SCATTER_GRID,
      xAxis: {
        ...logAxis(domain),
        name: logName("Market Value"),
        nameLocation: "middle",
        nameGap: 28,
      },
      yAxis: {
        type: "value",
        ...yAxisName("Shortage Pressure ($)"),
        min: 0,
      },
      tooltip: {
        ...chartTooltip,
        trigger: "item",
        formatter: (params) => {
          if (Array.isArray(params)) return "";
          const dataIndex = params.dataIndex;
          if (dataIndex == null) return "";
          const d = markets[dataIndex];
          if (!d) return "";
          return marketTooltip(d);
        },
      },
      series: [
        {
          id: "markets-stress",
          type: "scatter",
          data: markets.map((m) => ({
            id: m.market.market.key,
            name: m.market.market.name,
            value: [logPosition(m.marketValue, domain), m.shortagePressure],
          })),
          symbolSize: (_val, params) => {
            const d = markets[params.dataIndex];
            if (!d) return 6;
            const scaled = Math.sqrt((d.totalTaken / maxTaken) * 400) + 6;
            return Math.max(6, Math.min(36, scaled));
          },
          itemStyle: {
            ...dotRim,
            color: (params) => {
              const d = markets[params.dataIndex];
              return d?.market.colorHex ?? seriesColor(0);
            },
            opacity: 0.75,
          },
          labelLayout: { hideOverlap: true },
          label: {
            show: true,
            formatter: (params) => {
              const d = markets[params.dataIndex];
              if (!d) return "";
              return topMarkets.has(d.market.market.key) || markets.length <= 10
                ? d.market.market.name.replace(/ Market$/, "")
                : "";
            },
            ...chartText,
            ...labelHalo,
            position: "top",
            distance: 4,
          },
        },
      ],
    };
  }, [markets, topMarkets, maxTaken, domain]);

  const userSelectionRevision = useEu5UserSelectionRevision();
  const zoom = useBoxZoom(option, `markets-stress-${userSelectionRevision}`);
  const handleClick = useEu5EntityChartClick({
    kind: "market",
    backLabel: "Markets",
    getTarget: (params) => {
      const dataIndex = params.dataIndex;
      const market = dataIndex == null ? null : markets[dataIndex];
      return market
        ? {
            id: market.market.market.key,
            anchorLocationIdx: market.market.anchorLocationIdx,
            label: market.market.market.name,
          }
        : null;
    },
  });

  return (
    <>
      <div className="relative">
        <EChart
          option={zoom.option}
          style={{ height: "420px", width: "100%" }}
          onInit={(chart) => {
            handleClick(chart);
            return zoom.attach(chart);
          }}
        />
        <ResetZoom zoom={zoom} />
      </div>
      <p className="mt-1 text-[12px] text-game-ink-500">Dot area: total taken.</p>
    </>
  );
}
