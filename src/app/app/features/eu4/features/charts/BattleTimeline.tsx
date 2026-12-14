import { useEffect, useMemo, useRef } from "react";
import type { RefObject } from "react";
import type * as echarts from "echarts/core";
import { EChart } from "@/components/viz";
import type { EChartsOption } from "@/components/viz";
import { escapeEChartsHtml } from "@/components/viz/EChart";
import { divergingPoles } from "@/components/viz/echartsTheme";
import { Flag } from "@/features/eu4/components/avatars";
import { abbreviateInt, formatInt } from "@/lib/format";
import { isDarkMode } from "@/lib/dark";
import type { BattleSide, FortFall } from "@/wasm/wasm_eu4";
import type { BattleInfo, WarInfo } from "../../worker/module";
import type { useProvinceOnMap } from "../../hooks/useProvinceOnMap";

const grid = { left: 4, right: 40, top: 8 };
const plotHeight = 138;
const symbolSize = 10;
const rowHeight = symbolSize + 2;
const maxRows = 4;
/** Fort lane columns across the war, each a little wider than a marker */
const columns = 60;
const fortSeries = 2;

/** The smallest 1, 2, 3, 4, 5, 6 or 8 × 10ⁿ at or above x */
function niceCeil(x: number) {
  const magnitude = 10 ** Math.floor(Math.log10(x));
  return [1, 2, 3, 4, 5, 6, 8, 10].map((f) => f * magnitude).find((v) => v >= x) ?? x;
}

/** Each battle's losses over the war, attackers up and defenders down, and
 * each fort's fall in a lane beneath them. With no battles, only the lane. */
export function BattleTimeline({
  war,
  end,
  battles,
  fortFalls,
  onMap,
  chartRef,
}: {
  war: WarInfo;
  end: string;
  battles: BattleInfo[];
  fortFalls: FortFall[];
  onMap: ReturnType<typeof useProvinceOnMap>;
  chartRef: RefObject<echarts.ECharts | null>;
}) {
  const isDark = isDarkMode();
  const plot = battles.length > 0 ? plotHeight : 0;

  // Falls stack in their column, the attackers' captures above the
  // defenders', up to maxRows high. Hovering a column lists all of its falls.
  const lane = useMemo(() => {
    const attackers = new Set(war.attackers.members.map((x) => x.country.tag));
    const attacking = fortFalls.map((x) => attackers.has(x.takenBy.tag));
    const start = Date.parse(war.startDate);
    const width = (Date.parse(end) - start) / columns;
    // A fall on an ongoing war's last day belongs in the last column
    const bins = fortFalls.map((x) =>
      Math.min(columns - 1, Math.floor((Date.parse(x.date) - start) / width)),
    );
    const count = bins.map((bin) => bins.filter((x) => x === bin).length);
    const row = bins.map(
      (bin, i) =>
        bins.filter((x, j) => x === bin && (attacking[j] === attacking[i] ? j < i : attacking[j]))
          .length,
    );
    const rows = Math.min(maxRows, Math.max(0, ...count));
    const x = (bin: number) => start + (bin + 0.5) * width;
    return {
      attacking,
      bins,
      count,
      row,
      rows,
      x,
      height: rows > 0 ? (rows + 1.5) * rowHeight : 0,
    };
  }, [war, end, fortFalls]);

  // The chart's handlers outlive a render, so they read the latest battles
  // and fort falls (a reparsed save can add some) through a ref.
  const latest = useRef({ battles, fortFalls, bins: lane.bins, onMap });
  useEffect(() => {
    latest.current = { battles, fortFalls, bins: lane.bins, onMap };
  });

  const option = useMemo((): EChartsOption => {
    const ink = isDark ? "#bbb" : "#666";
    const peak = niceCeil(
      Math.max(1, ...battles.flatMap((x) => [x.attacker.losses, x.defender.losses])),
    );

    const fortColor = (i: number) =>
      lane.attacking[i] ? divergingPoles.warm : divergingPoles.cool;
    const exits = new Map<string, string[]>();
    for (const [side, label] of [
      [war.attackers, "attackers"],
      [war.defenders, "defenders"],
    ] as const) {
      for (const { country, exited } of side.members) {
        if (exited && (!war.endDate || exited < war.endDate)) {
          exits.set(exited, [...(exits.get(exited) ?? []), `${country.name} left the ${label}`]);
        }
      }
    }

    // Separate peaces, drawn through both the battles and the fort lane
    const peaces = {
      symbol: "none",
      label: { show: false },
      lineStyle: { color: ink, type: "dashed" as const, width: 1 },
      emphasis: { lineStyle: { width: 1 } },
      tooltip: {
        trigger: "item" as const,
        formatter: (params: unknown) => (params as { name: string }).name,
      },
      data: [...exits].map(([date, names]) => ({
        xAxis: Date.parse(date),
        name: `<div>${date}</div>${names.map((x) => `<div>${escapeEChartsHtml(x)}</div>`).join("")}`,
      })),
    };

    const sideLine = (side: BattleSide, color: string) =>
      `<div style="display:flex;justify-content:space-between;gap:16px">` +
      `<span><span style="color:${color}">●</span> ${escapeEChartsHtml(side.country.name)}</span>` +
      `<span>−${formatInt(side.losses)}</span></div>`;

    return {
      useUTC: true,
      grid: [
        { ...grid, height: Math.max(1, plot) },
        { ...grid, top: grid.top + plot, height: Math.max(1, lane.height) },
      ],
      tooltip: {
        trigger: "axis",
        // Hide at once on leave, so a delayed hide can't clear a table row's map hover
        hideDelay: 0,
        axisPointer: { type: "line", lineStyle: { color: ink, type: "solid", width: 1 } },
        backgroundColor: isDark ? "#1e293b" : "#fff",
        borderColor: isDark ? "#334155" : "#e5e7eb",
        textStyle: { color: isDark ? "#e2e8f0" : "#111827", fontSize: 12 },
        formatter: (params) => {
          const items = Array.isArray(params) ? params : [params];
          const battleTips = [
            ...new Set(items.filter((x) => x.seriesIndex !== fortSeries).map((x) => x.dataIndex)),
          ].map((i) => {
            const x = battles[i];
            const victor = (x.attackerWon ? x.attacker : x.defender).country.name;
            return (
              `<div><b>${escapeEChartsHtml(x.name)}</b> ${x.date}</div>` +
              `<div>${escapeEChartsHtml(victor)} won</div>` +
              sideLine(x.attacker, divergingPoles.warm) +
              sideLine(x.defender, divergingPoles.cool)
            );
          });
          const fort = items.find((x) => x.seriesIndex === fortSeries);
          const fortTips = fortFalls.flatMap((x, i) =>
            fort && lane.bins[i] === lane.bins[fort.dataIndex]
              ? `<div><b>${escapeEChartsHtml(x.name)}</b> ${x.date}</div>` +
                `<div><span style="color:${fortColor(i)}">◆</span> ` +
                escapeEChartsHtml(`${x.takenBy.name} took it from ${x.takenFrom.name}`) +
                `</div>`
              : [],
          );
          return [...battleTips, ...fortTips].join(`<div style="height:8px"></div>`);
        },
      },
      xAxis: [0, 1].map((gridIndex) => ({
        type: "time",
        gridIndex,
        min: Date.parse(war.startDate),
        max: Date.parse(end),
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { show: false },
        axisLabel: { show: gridIndex === 1, color: ink, hideOverlap: true, margin: 10 },
      })),
      yAxis: [
        {
          type: "value",
          position: "right",
          min: -peak,
          max: peak,
          interval: peak,
          axisLabel: {
            show: battles.length > 0,
            color: ink,
            // The top label gives the scale; the gutter beside the lane is its own
            formatter: (value: number) => (value > 0 ? abbreviateInt(value) : ""),
          },
          splitLine: {
            show: battles.length > 0,
            lineStyle: { color: isDark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.1)" },
          },
        },
        { type: "value", gridIndex: 1, show: false, min: 0.5 - lane.rows, max: 2 },
      ],
      series: [
        {
          type: "bar",
          barWidth: 4,
          barGap: "-100%",
          itemStyle: { color: divergingPoles.warm, borderRadius: [2, 2, 0, 0] },
          data: battles.map((x) => [Date.parse(x.date), x.attacker.losses]),
          markLine: peaces,
        },
        {
          type: "bar",
          barWidth: 4,
          itemStyle: { color: divergingPoles.cool, borderRadius: [0, 0, 2, 2] },
          data: battles.map((x) => [Date.parse(x.date), -x.defender.losses]),
        },
        {
          type: "scatter",
          xAxisIndex: 1,
          yAxisIndex: 1,
          symbol: "diamond",
          symbolSize,
          markLine: peaces,
          // A full column's last place counts the falls it can't show
          data: fortFalls.map((_, i) => {
            const more = lane.count[i] > maxRows && lane.row[i] === maxRows - 1;
            return {
              value: [lane.x(lane.bins[i]), -lane.row[i]],
              label: {
                show: more,
                position: "inside",
                formatter: `+${lane.count[i] - maxRows + 1}`,
                color: ink,
                fontSize: 10,
              },
              itemStyle: {
                color: more ? "transparent" : fortColor(i),
                borderColor: isDark ? "#0f172a" : "#fff",
                borderWidth: more ? 0 : 1,
              },
            };
          }),
        },
      ],
    };
  }, [war, end, battles, fortFalls, lane, plot, isDark]);

  const onInit = (chart: echarts.ECharts) => {
    chartRef.current = chart;
    let hovered: number | undefined;
    chart.on("showTip", (e) => {
      // A separate peace's tip has no axis data.
      const { dataByCoordSys, dataIndex, seriesIndex } = e as {
        dataByCoordSys?: unknown;
        dataIndex: number;
        seriesIndex: number;
      };
      if (!dataByCoordSys) return;
      const { battles, fortFalls, bins, onMap } = latest.current;
      if (seriesIndex === fortSeries) {
        // A fort lights its whole column and pans to its own province
        hovered = fortFalls[dataIndex]?.provinceId;
        const column = fortFalls.filter((_, i) => bins[i] === bins[dataIndex]);
        onMap.hover(column.map((x) => x.provinceId));
      } else {
        hovered = battles[dataIndex]?.location;
        onMap.hover(hovered ?? null);
      }
    });
    chart.on("hideTip", () => {
      hovered = undefined;
      latest.current.onMap.hover(null);
    });
    chart.getZr().on("click", () => {
      if (hovered !== undefined) latest.current.onMap.go(hovered);
    });
    return () => {
      if (chartRef.current === chart) chartRef.current = null;
    };
  };

  return (
    <div className="relative">
      <EChart
        option={option}
        onInit={onInit}
        style={{ height: grid.top + plot + lane.height + 28, width: "100%" }}
      />
      {lane.rows > 0 && (
        <span
          className="pointer-events-none absolute text-xs text-gray-500 dark:text-gray-400"
          style={{ right: 4, top: grid.top + plot + (1.5 + lane.rows / 2) * rowHeight - 8 }}
        >
          Forts
        </span>
      )}
      {/* Each side's leader beside its half, between the axis labels */}
      {plot > 0 &&
        [war.attackers.original, war.defenders.original].map((x, i) => (
          <div
            key={i}
            className="pointer-events-none absolute"
            style={{ right: grid.right - 28, top: grid.top + (plotHeight * (1 + 2 * i)) / 4 - 10 }}
          >
            <Flag tag={x.tag} name={x.name}>
              <Flag.Image size="xs" />
            </Flag>
          </div>
        ))}
    </div>
  );
}
