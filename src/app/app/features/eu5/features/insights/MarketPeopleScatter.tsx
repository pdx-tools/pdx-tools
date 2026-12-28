import { useEffect, useMemo } from "react";
import type * as echarts from "echarts/core";
import type { MarketPeopleRow } from "@/wasm/wasm_eu5";
import { EChart, useEChartInstance } from "@/components/viz";
import type { EChartsOption } from "@/components/viz";
import { escapeEChartsHtml } from "@/components/viz/EChart";
import { neutralMark, yAxisName, useChartChrome } from "@/components/viz/echartsTheme";
import {
  formatExact,
  formatExactPerMillion,
  formatFixed,
  formatPercent,
  formatPerMillion,
} from "../../numberFormatting";
import {
  dotLabelLayout,
  floorMarker,
  logAxis,
  logDomain,
  logPosition,
  underFloor,
} from "./countryScatter";
import type { FloorMarker, LabelDot } from "./countryScatter";
import { useEu5UserSelectionRevision } from "../../store/eu5Store";
import { inWindow, logName, ResetZoom, SCATTER_GRID, useBoxZoom } from "./scatterZoom";
import type { ZoomView } from "./scatterZoom";
import { useEu5EntityChartEvents } from "./useEntityChartEvents";
import { useChartHover } from "./marketHover";
import type { MarketHoverSetter } from "./marketHover";
import { notedUnownedShare, rankAmong, shortMarketName } from "./marketPeople";
import type { SelectionMode } from "./marketPeople";

/** The markets that the scatter names with no zoom, by value per 1M people */
const TOP_NAMES = 8;
const FIELD_DOT = 6;
const NAMED_DOT = 7;
const MARKED_DOT = 10;

interface MarketDot extends LabelDot {
  row: MarketPeopleRow;
  color: string;
  opacity: number;
  rim: boolean;
  floor: FloorMarker | undefined;
}

/** A ring around a hovered market's dot */
function ringSeries(dot: MarketDot | null, ink: string) {
  return {
    id: "ring",
    type: "scatter" as const,
    // The ring jumps to the next market, and does not slide over others.
    animation: false,
    z: 4,
    silent: true,
    symbolSize: (dot?.symbolSize ?? MARKED_DOT) + 6,
    // A wedge in the corner sits off its point, and its ring with it.
    symbolOffset: dot?.floor?.symbolOffset ?? [0, 0],
    itemStyle: { color: "transparent", borderColor: ink, borderWidth: 1.5 },
    data: dot ? [dot.value] : [],
  };
}

function tooltip(row: MarketPeopleRow, marketCount: number): string {
  const unowned = notedUnownedShare(row.people);
  return [
    `<strong>${escapeEChartsHtml(shortMarketName(row.market.market.name))}</strong>`,
    `Market value: ${formatExact(row.marketValue)}`,
    `People: ${formatFixed(row.people.total, 0)}`,
    `Value per 1M people: ${formatExactPerMillion(row.valuePerMillion) ?? formatPerMillion(row.valuePerMillion)} (${rankAmong(row.ranks.valuePerMillion, marketCount)})`,
    ...(unowned === null
      ? []
      : [`In unowned land: ${formatFixed(row.people.unowned, 0)} (${formatPercent(unowned)})`]),
    ...(row.owner ? [`Owner: ${escapeEChartsHtml(row.owner.country.name)}`] : []),
  ].join("<br/>");
}

/**
 * Every market by people and market value, both on log axes. The dashed line
 * is the median value per 1M people, so a market above it has more value per
 * person than the median market.
 */
export function MarketPeopleScatter({
  rows,
  mode,
  medianPerMillion,
  onZoomChange,
  hovered,
  onHover,
}: {
  /** Every market */
  rows: MarketPeopleRow[];
  mode: SelectionMode;
  medianPerMillion: number;
  /** The markets in a box zoom, or null with no zoom */
  onZoomChange: (markets: Set<number> | null) => void;
  /** The market to ring */
  hovered: number | null;
  onHover: MarketHoverSetter;
}) {
  const chrome = useChartChrome();
  const [chart, onInit] = useEChartInstance();
  const domain = useMemo(
    () => ({
      x: logDomain(rows.map((r) => r.people.total)),
      y: logDomain(rows.map((r) => r.marketValue)),
    }),
    [rows],
  );

  const dots = useMemo(() => {
    const few = mode.kind === "few";
    const marked = new Set(mode.kind === "world" ? [] : mode.rows.map((r) => r.market.market.key));
    const named = new Set(
      few
        ? marked
        : [...mode.rows]
            .sort((a, b) => b.valuePerMillion - a.valuePerMillion)
            .slice(0, TOP_NAMES)
            .map((r) => r.market.market.key),
    );
    const list = rows.map((row): MarketDot => {
      const key = row.market.market.key;
      const isMarked = marked.has(key);
      const labeled = named.has(key);
      const symbolSize = isMarked
        ? few
          ? MARKED_DOT
          : NAMED_DOT
        : labeled
          ? NAMED_DOT
          : FIELD_DOT;
      const floor = floorMarker(
        underFloor(row.people.total, domain.x.floor),
        underFloor(row.marketValue, domain.y.floor),
        symbolSize,
      );
      return {
        row,
        value: [logPosition(row.people.total, domain.x), logPosition(row.marketValue, domain.y)],
        symbolSize,
        name: shortMarketName(row.market.market.name),
        // A named dot keeps the other names off it.
        colored: isMarked || labeled,
        labeled,
        marked: isMarked,
        priority: row.valuePerMillion,
        color: isMarked ? (few ? row.market.colorHex : chrome.ink.selection) : neutralMark,
        opacity: isMarked ? 1 : labeled ? 0.9 : 0.5,
        rim: isMarked,
        floor,
        offset: floor?.symbolOffset,
      };
    });
    // The marked dots go last, so they are on top.
    const layer = (d: MarketDot) => (d.marked ? 2 : d.labeled ? 1 : 0);
    return list.sort((a, b) => layer(a) - layer(b));
  }, [chrome, rows, mode, domain]);

  const option = useMemo(() => {
    const perPerson = medianPerMillion / 1e6;
    const xAxis = {
      ...logAxis(domain.x),
      name: logName("People"),
      nameLocation: "middle" as const,
      nameGap: 28,
    };
    const yAxis = { ...logAxis(domain.y), ...yAxisName(logName("Market value")) };
    return (chart: echarts.ECharts, view?: ZoomView): EChartsOption => {
      const zoomed = view?.zoomed ?? false;
      return {
        grid: SCATTER_GRID,
        xAxis,
        yAxis,
        tooltip: {
          ...chrome.tooltip,
          trigger: "item",
          formatter: (params) => {
            if (Array.isArray(params) || params.seriesIndex !== 1) return "";
            const dot = dots[params.dataIndex];
            return dot ? tooltip(dot.row, rows.length) : "";
          },
        },
        series: [
          {
            id: "market-people-median",
            type: "line",
            silent: true,
            symbol: "none",
            clip: true,
            lineStyle: { color: chrome.ink.secondary, width: 1, type: "dashed" },
            data: [
              // Past both ends, so that a zoom that rounds its axis out keeps the whole line.
              [domain.x.floor, domain.x.floor * perPerson],
              [domain.x.ceiling * 10, domain.x.ceiling * 10 * perPerson],
            ],
          },
          {
            id: "market-people-scatter",
            type: "scatter",
            data: dots.map((dot) => ({
              id: dot.row.market.market.key,
              value: dot.value,
              symbolSize: dot.symbolSize,
              ...dot.floor,
              itemStyle: {
                ...(dot.rim ? chrome.rim : { borderWidth: 0 }),
                color: dot.color,
                opacity: dot.opacity,
              },
            })),
            label: {
              show: true,
              ...chrome.text,
              ...chrome.halo,
              formatter: (params) => dots[params.dataIndex]?.name ?? "",
            },
            labelLine: { show: true, lineStyle: { color: chrome.ink.muted, width: 1 } },
            // In a zoom, each dot with room has a name.
            labelLayout: dotLabelLayout(dots, chart, 1, () => zoomed),
          },
          ringSeries(null, chrome.ink.primary),
        ],
      };
    };
  }, [chrome, domain, dots, medianPerMillion, rows.length]);

  const userSelectionRevision = useEu5UserSelectionRevision();
  const zoom = useBoxZoom(chart, option, `market-people-${userSelectionRevision}`);

  useEffect(() => {
    if (!chart || chart.isDisposed()) return;
    const dot =
      hovered === null ? undefined : dots.find((d) => d.row.market.market.key === hovered);
    chart.setOption({ series: [ringSeries(dot ?? null, chrome.ink.primary)] });
  }, [chrome, chart, hovered, dots, zoom.option]);
  const zoomWindow = zoom.window;
  useEffect(() => {
    onZoomChange(
      zoomWindow
        ? new Set(
            dots.filter((d) => inWindow(d.value, zoomWindow)).map((d) => d.row.market.market.key),
          )
        : null,
    );
  }, [zoomWindow, dots, onZoomChange]);

  useChartHover(
    chart,
    (params) =>
      params.seriesIndex === 1 ? (dots[params.dataIndex]?.row.market.market.key ?? null) : null,
    onHover,
  );

  const events = useEu5EntityChartEvents({
    kind: "market",
    mapHover: false,
    getTarget: (params) => {
      const dot = params.seriesIndex === 1 ? dots[params.dataIndex] : undefined;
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
    <>
      <div className="relative">
        <EChart
          option={zoom.option}
          style={{ height: "420px", width: "100%" }}
          onInit={onInit}
          onEvents={events}
        />
        <ResetZoom zoom={zoom} />
      </div>
      <p className="mt-1 text-[12px] text-game-ink-500">
        Dashed line: median value per 1M people, {formatPerMillion(medianPerMillion)}.
        {zoom.zoomed ? "" : " Drag a box to zoom."}
      </p>
    </>
  );
}
