import { useCallback, useEffect, useMemo, useRef, useEffectEvent, useState } from "react";
import type * as echarts from "echarts/core";
import type { MarketPeopleRow } from "@/wasm/wasm_eu5";
import { EChart } from "@/components/viz";
import type { EChartsOption } from "@/components/viz";
import { escapeEChartsHtml } from "@/components/viz/EChart";
import {
  chartInk,
  chartText,
  chartTooltip,
  dotRim,
  labelHalo,
  neutralMark,
  selectionColor,
} from "@/components/viz/echartsTheme";
import { formatCount, formatPercentTick, formatShare } from "../../numberFormatting";
import { MarketLink } from "../profiles/EntityLink";
import { EntityName } from "../../components/EntityName";
import { POP_TYPE_LABELS } from "./populationConstants";
import {
  hoverShares,
  POP_TYPE_INDEXES,
  rankAmong,
  shortMarketName,
  stackOffsets,
  stripScale,
  stripSpread,
  typeShare,
  zeroCount,
} from "./marketPeople";
import type { MarketColumnMedians, PopTypeIndex, SelectionMode, StripScale } from "./marketPeople";
import { useEu5EntityChartClick } from "./useEntityChartClick";
import { followChartHover } from "./marketHover";
import type { MarketHoverSetter } from "./marketHover";
import type { SeriesOption } from "./countryScatter";

const ROW_HEIGHT = 30;
/** Room at each end of a strip, so that a dot on an end stays whole */
const STRIP_PAD = 7;
const FIELD_DOT = 5;
const TRACK = "rgba(255,255,255,0.1)";
const MARKED_DOT = 9;
/** Field dots spread over this middle part of a row */
const SPREAD = 0.6;
/** A dot of six or more selected markets, all in one color */
const SELECTED_DOT = 7;
/** Half the height of the tick at a strip's end, as a share of the row */
const END_TICK = 4 / ROW_HEIGHT;

/** A dot of a market on one strip */
interface StripDot {
  row: MarketPeopleRow;
  type: PopTypeIndex;
  share: number;
}

function dotTooltip({ row, type, share }: StripDot, marketCount: number): string {
  return [
    `<strong>${escapeEChartsHtml(shortMarketName(row.market.market.name))}</strong>`,
    `${POP_TYPE_LABELS[type]}: ${formatShare(share)} (${formatCount(row.people.byType[type])})`,
    `Rank: ${rankAmong(row.ranks.typeShares[type]!, marketCount)}`,
    `People: ${formatCount(row.people.total)}`,
  ].join("<br/>");
}

function endLabel(scale: StripScale): string {
  return `${scale.past ? "≥" : ""}${formatPercentTick(scale.end)}`;
}

/**
 * Every market on each pop type's own strip, at its share of the market's
 * people. Selected markets stand out from the grey field. A tall upright tick
 * is the median of all markets, and a short muted tick is the strip's end.
 */
export function PopTypeStrips({
  rows,
  mode,
  medians,
  hovered,
  onHover,
}: {
  /** Every market */
  rows: MarketPeopleRow[];
  mode: SelectionMode;
  medians: MarketColumnMedians;
  /** The market to ring on each strip */
  hovered: number | null;
  onHover: MarketHoverSetter;
}) {
  const chartRef = useRef<echarts.ECharts | null>(null);
  // Where each market's dot is on each strip, from the last draw.
  const placesRef = useRef<Map<number, [number, number]>[]>([]);
  const strips = useMemo(
    () =>
      POP_TYPE_INDEXES.map((type) => ({
        type,
        scale: stripScale(rows, type),
        zeros: zeroCount(rows, type),
      })),
    [rows],
  );

  // Each strip has three series: the field, the median, and the selected markets.
  const layers = useMemo(() => {
    const marked = new Set(mode.kind === "world" ? [] : mode.rows.map((r) => r.market.market.key));
    return strips.map(({ type, zeros }) => {
      const field: StripDot[] = [];
      const selected: StripDot[] = [];
      for (const row of rows) {
        const dot = { row, type, share: typeShare(row.people, type) };
        if (marked.has(row.market.market.key)) selected.push(dot);
        // A count stands in for the markets with none.
        else if (!(zeros !== null && dot.share === 0)) field.push(dot);
      }
      return { field, selected };
    });
  }, [strips, rows, mode]);

  const dotAt = useCallback(
    (seriesIndex: number, dataIndex: number): StripDot | undefined => {
      const layer = layers[Math.floor(seriesIndex / 3)];
      const kind = seriesIndex % 3;
      return kind === 0
        ? layer?.field[dataIndex]
        : kind === 2
          ? layer?.selected[dataIndex]
          : undefined;
    },
    [layers],
  );

  // A hovered market has a ring on each strip, with its share where it has people.
  const ringSeries = useCallback(
    (market: number | null): SeriesOption[] => {
      const row = market === null ? undefined : rows.find((r) => r.market.market.key === market);
      const shares = new Map(row ? hoverShares(row.people).map((s) => [s.type, s.share]) : []);
      return strips.map(({ type }, i) => {
        const share = shares.get(type);
        const at = (market !== null && placesRef.current[i]?.get(market)) || [0, 0.5];
        // The share reads above the ring, and to its side near an end of the
        // strip or on the top strip, which has no room above it.
        const along = at[0] / strips[i]!.scale.end;
        const side = along > 0.5 ? "left" : "right";
        const position = i === 0 || along < 0.1 || along > 0.9 ? side : "top";
        return {
          id: `ring-${i}`,
          type: "scatter",
          xAxisIndex: i,
          yAxisIndex: i,
          z: 4,
          silent: true,
          symbolSize: MARKED_DOT + 5,
          itemStyle: { color: "transparent", borderColor: chartInk.primary, borderWidth: 1.5 },
          label: {
            show: share !== undefined,
            position,
            distance: 2,
            ...chartText,
            ...labelHalo,
            formatter: () => (share === undefined ? "" : formatShare(share)),
          },
          data: row ? [at] : [],
        };
      });
    },
    [rows, strips],
  );

  // Selected dots stack by their distance in px, so the chart lays out again at a new width.
  const [width, setWidth] = useState(0);
  const sizeRef = useRef<ResizeObserver | null>(null);
  const measure = useCallback((element: HTMLDivElement | null) => {
    sizeRef.current?.disconnect();
    if (!element) return;
    sizeRef.current = new ResizeObserver(([entry]) =>
      setWidth(Math.round((entry?.contentRect.width ?? 0) / 4) * 4),
    );
    sizeRef.current.observe(element);
  }, []);

  const option = useMemo(() => {
    const few = mode.kind === "few";
    return (chart: echarts.ECharts): EChartsOption => {
      const plotWidth = Math.max(1, (width || chart.getWidth()) - 2 * STRIP_PAD);
      const selectedDot = few ? MARKED_DOT : SELECTED_DOT;
      const places = strips.map(() => new Map<number, [number, number]>());
      placesRef.current = places;
      const axis = (i: number, max: number) => ({
        gridIndex: i,
        type: "value" as const,
        min: 0,
        max,
        show: false,
      });

      const series = strips.flatMap(({ type, scale }, i): SeriesOption[] => {
        const { field, selected } = layers[i]!;
        const place = (share: number) => Math.min(share, scale.end);
        const spread = (d: StripDot) =>
          0.5 + (stripSpread(d.row.market.market.key, type) - 0.5) * SPREAD;
        // Selected markets sit on the midline and stack where they meet, in the row.
        const offsets = stackOffsets(
          selected.map((d) => place(d.share)),
          (selectedDot / plotWidth) * scale.end,
          selectedDot / ROW_HEIGHT,
          // The dot's rim takes half a px more, and a px stays clear of the next row.
          (ROW_HEIGHT - selectedDot - 3) / 2 / ROW_HEIGHT,
        );
        const dots = (
          list: StripDot[],
          y: (d: StripDot, n: number) => number,
          style: (d: StripDot) => object,
          size: number,
          z: number,
        ): SeriesOption => ({
          type: "scatter",
          xAxisIndex: i,
          yAxisIndex: i,
          z,
          symbolSize: size,
          // A hovered dot has a ring, so it does not grow.
          emphasis: { scale: false },
          data: list.map((d, n) => {
            // A market past the end sits on it, pointing past it.
            const past = d.share > scale.end;
            const value: [number, number] = [place(d.share), y(d, n)];
            places[i]!.set(d.row.market.market.key, value);
            return {
              value,
              symbol: past ? "triangle" : "circle",
              symbolRotate: past ? -90 : 0,
              itemStyle: style(d),
            };
          }),
        });
        return [
          dots(field, spread, () => ({ color: neutralMark, opacity: 0.55 }), FIELD_DOT, 1),
          {
            type: "scatter",
            xAxisIndex: i,
            yAxisIndex: i,
            // Over the selected dots and under the hover ring, with a dark edge to stand clear.
            z: 3,
            symbol: "rect",
            // A 1px edge is drawn half inside, so the light core stays 2 by 16 px.
            symbolSize: [3, 17],
            itemStyle: { color: chartInk.secondary, borderColor: chartInk.surface, borderWidth: 1 },
            // A median past the end sits on it; its tooltip has the value.
            data: [[Math.min(medians.shares[type], scale.end), 0.5]],
            // The row's track, from 0 to its end, which has a short tick like an axis end.
            markLine: {
              // Under the dots, which sit on the track.
              z: 0,
              silent: true,
              symbol: "none",
              label: { show: false },
              lineStyle: { color: TRACK, width: 1, type: "solid" },
              data: [
                [{ coord: [0, 0.5] }, { coord: [scale.end, 0.5] }],
                [
                  { coord: [scale.end, 0.5 - END_TICK], lineStyle: { color: chartInk.muted } },
                  { coord: [scale.end, 0.5 + END_TICK] },
                ],
              ],
            },
          },
          dots(
            selected,
            (_, n) => 0.5 + (offsets[n] ?? 0),
            (d) => ({ ...dotRim, color: few ? d.row.market.colorHex : selectionColor }),
            selectedDot,
            2,
          ),
        ];
      });
      // Rings for a hovered market go last, one for each strip.
      series.push(...ringSeries(null));

      return {
        animation: false,
        grid: strips.map((_, i) => ({
          left: STRIP_PAD,
          right: STRIP_PAD,
          top: i * ROW_HEIGHT,
          height: ROW_HEIGHT,
        })),
        xAxis: strips.map(({ scale }, i) => axis(i, scale.end)),
        yAxis: strips.map((_, i) => axis(i, 1)),
        tooltip: {
          ...chartTooltip,
          trigger: "item",
          confine: true,
          formatter: (params) => {
            if (Array.isArray(params)) return "";
            const seriesIndex = params.seriesIndex ?? -1;
            if (seriesIndex >= strips.length * 3) return "";
            if (seriesIndex % 3 === 1) {
              const { type, scale } = strips[Math.floor(seriesIndex / 3)]!;
              return [
                `Median of ${formatCount(rows.length)} markets: ${formatShare(medians.shares[type])}`,
                `This row runs from 0 to ${formatPercentTick(scale.end)}`,
              ].join("<br/>");
            }
            const dot = dotAt(seriesIndex, params.dataIndex);
            return dot ? dotTooltip(dot, rows.length) : "";
          },
        },
        series,
      };
    };
  }, [strips, layers, dotAt, ringSeries, rows.length, mode.kind, medians, width]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || chart.isDisposed()) return;
    chart.setOption({ series: ringSeries(hovered) });
  }, [hovered, ringSeries, option]);

  const marketAt = useEffectEvent(
    (params: echarts.ECElementEvent) =>
      dotAt(params.seriesIndex ?? -1, params.dataIndex)?.row.market.market.key ?? null,
  );

  const handleClick = useEu5EntityChartClick({
    kind: "market",
    backLabel: "Markets",
    mapHover: false,
    getTarget: (params) => {
      const dot = dotAt(params.seriesIndex ?? -1, params.dataIndex ?? -1);
      if (!dot) return null;
      const { market } = dot.row;
      return {
        id: market.market.key,
        anchorLocationIdx: market.anchorLocationIdx,
        label: market.market.name,
      };
    },
  });

  return (
    <div className="flex flex-col gap-2">
      {mode.kind === "few" && (
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          {mode.rows.map((r) => (
            <span
              key={r.market.market.key}
              onMouseEnter={() => onHover(r.market.market.key)}
              onMouseLeave={() => onHover(null)}
            >
              <MarketLink market={r.market} backLabel="Markets">
                <EntityName className="text-[12px] font-medium">
                  {shortMarketName(r.market.market.name)}
                </EntityName>
              </MarketLink>
            </span>
          ))}
        </div>
      )}
      <div className="grid grid-cols-[minmax(0,auto)_1fr_auto] gap-x-2">
        <div className="flex flex-col">
          {strips.map(({ type, zeros }) => (
            <div
              key={type}
              className="flex items-center justify-between gap-3 text-[12px]"
              style={{ height: ROW_HEIGHT }}
            >
              <span className="text-game-ink-100">{POP_TYPE_LABELS[type]}</span>
              {zeros !== null && (
                <span className="font-game-num text-game-ink-500 tabular-nums">
                  {formatCount(zeros)} at 0%
                </span>
              )}
            </div>
          ))}
        </div>
        <div ref={measure} className="min-w-0">
          <EChart
            option={option}
            style={{ height: ROW_HEIGHT * strips.length, width: "100%" }}
            onInit={(chart) => {
              chartRef.current = chart;
              handleClick(chart);
              followChartHover(chart, marketAt, onHover);
            }}
          />
        </div>
        <div className="flex flex-col">
          {strips.map(({ type, scale }) => (
            <div
              key={type}
              className="flex items-center justify-end font-game-ui text-[12px] text-game-ink-500"
              style={{ height: ROW_HEIGHT }}
            >
              {endLabel(scale)}
            </div>
          ))}
        </div>
      </div>
      <p className="-mt-1 text-[12px] text-game-ink-500">
        Tall tick: median of all {formatCount(rows.length)} markets.
      </p>
    </div>
  );
}
