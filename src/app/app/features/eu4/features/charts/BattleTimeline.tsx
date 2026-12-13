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
import type { BattleSide } from "@/wasm/wasm_eu4";
import type { BattleInfo, WarInfo } from "../../worker/module";
import type { useProvinceOnMap } from "../../hooks/useProvinceOnMap";

const height = 170;
const grid = { left: 4, right: 40, top: 8, bottom: 24 };
const plotHeight = height - grid.top - grid.bottom;

/** The smallest 1, 2, 3, 4, 5, 6 or 8 × 10ⁿ at or above x */
function niceCeil(x: number) {
  const magnitude = 10 ** Math.floor(Math.log10(x));
  return [1, 2, 3, 4, 5, 6, 8, 10].map((f) => f * magnitude).find((v) => v >= x) ?? x;
}

/** Each battle's losses over the war, attackers up and defenders down */
export function BattleTimeline({
  war,
  end,
  battles,
  onMap,
  chartRef,
}: {
  war: WarInfo;
  end: string;
  battles: BattleInfo[];
  onMap: ReturnType<typeof useProvinceOnMap>;
  chartRef: RefObject<echarts.ECharts | null>;
}) {
  const isDark = isDarkMode();

  // The chart's handlers outlive a render, so they read the latest battles
  // (a reparsed save can add some) through a ref.
  const latest = useRef({ battles, onMap });
  useEffect(() => {
    latest.current = { battles, onMap };
  });

  const option = useMemo((): EChartsOption => {
    const ink = isDark ? "#bbb" : "#666";
    const peak = niceCeil(
      Math.max(1, ...battles.flatMap((x) => [x.attacker.losses, x.defender.losses])),
    );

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

    const sideLine = (side: BattleSide, color: string) =>
      `<div style="display:flex;justify-content:space-between;gap:16px">` +
      `<span><span style="color:${color}">●</span> ${escapeEChartsHtml(side.country.name)}</span>` +
      `<span>−${formatInt(side.losses)}</span></div>`;

    return {
      useUTC: true,
      grid,
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "line", lineStyle: { color: ink, type: "solid", width: 1 } },
        backgroundColor: isDark ? "#1e293b" : "#fff",
        borderColor: isDark ? "#334155" : "#e5e7eb",
        textStyle: { color: isDark ? "#e2e8f0" : "#111827", fontSize: 12 },
        formatter: (params) => {
          const indices = new Set(
            (Array.isArray(params) ? params : [params]).map((x) => x.dataIndex),
          );
          return [...indices]
            .map((i) => {
              const x = battles[i];
              const victor = (x.attackerWon ? x.attacker : x.defender).country.name;
              return (
                `<div><b>${escapeEChartsHtml(x.name)}</b> ${x.date}</div>` +
                `<div>${escapeEChartsHtml(victor)} won</div>` +
                sideLine(x.attacker, divergingPoles.warm) +
                sideLine(x.defender, divergingPoles.cool)
              );
            })
            .join(`<div style="height:8px"></div>`);
        },
      },
      xAxis: {
        type: "time",
        min: Date.parse(war.startDate),
        max: Date.parse(end),
        axisLine: { show: false },
        axisTick: { show: false },
        splitLine: { show: false },
        axisLabel: { color: ink, hideOverlap: true },
      },
      yAxis: {
        type: "value",
        position: "right",
        min: -peak,
        max: peak,
        interval: peak,
        axisLabel: {
          color: ink,
          formatter: (value: number) => (value === 0 ? "" : abbreviateInt(Math.abs(value))),
        },
        splitLine: {
          lineStyle: { color: isDark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.1)" },
        },
      },
      series: [
        {
          type: "bar",
          barWidth: 4,
          barGap: "-100%",
          itemStyle: { color: divergingPoles.warm, borderRadius: [2, 2, 0, 0] },
          data: battles.map((x) => [Date.parse(x.date), x.attacker.losses]),
          markLine: {
            symbol: "none",
            label: { show: false },
            lineStyle: { color: ink, type: "dashed", width: 1 },
            emphasis: { lineStyle: { width: 1 } },
            tooltip: {
              trigger: "item",
              formatter: (params) => (params as { name: string }).name,
            },
            data: [...exits].map(([date, names]) => ({
              xAxis: Date.parse(date),
              name: `<div>${date}</div>${names.map((x) => `<div>${escapeEChartsHtml(x)}</div>`).join("")}`,
            })),
          },
        },
        {
          type: "bar",
          barWidth: 4,
          itemStyle: { color: divergingPoles.cool, borderRadius: [0, 0, 2, 2] },
          data: battles.map((x) => [Date.parse(x.date), -x.defender.losses]),
        },
      ],
    };
  }, [war, end, battles, isDark]);

  const onInit = (chart: echarts.ECharts) => {
    chartRef.current = chart;
    let hovered: BattleInfo | undefined;
    chart.on("showTip", (e) => {
      // A separate peace's tip has no axis data.
      const { dataByCoordSys, dataIndex } = e as { dataByCoordSys?: unknown; dataIndex: number };
      if (!dataByCoordSys) return;
      hovered = latest.current.battles[dataIndex];
      latest.current.onMap.hover(hovered?.location ?? null);
    });
    chart.on("hideTip", () => {
      hovered = undefined;
      latest.current.onMap.hover(null);
    });
    chart.getZr().on("click", () => {
      if (hovered) latest.current.onMap.go(hovered.location);
    });
    return () => {
      if (chartRef.current === chart) chartRef.current = null;
    };
  };

  return (
    <div className="relative">
      <EChart option={option} onInit={onInit} style={{ height, width: "100%" }} />
      {/* Each side's leader beside its half, between the axis labels */}
      {[war.attackers.original, war.defenders.original].map((x, i) => (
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
