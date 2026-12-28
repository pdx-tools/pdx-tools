import { useMemo } from "react";
import { formatInt } from "@/lib/format";
import { formatPercent } from "../../../numberFormatting";
import type { CountryReligionSection, ReligionShare } from "@/wasm/wasm_eu5";
import { EChart } from "@/components/viz";
import type { EChartsOption } from "@/components/viz";
import { escapeEChartsHtml } from "@/components/viz/EChart";
import { useChartChrome } from "@/components/viz/echartsTheme";
import { SectionTitle } from "../../../components";

export function ReligionTabContent({ data }: { data: CountryReligionSection }) {
  const { religionBreakdown } = data;
  if (religionBreakdown.length === 0) {
    return <p className="text-sm text-game-ink-500">No religion data.</p>;
  }

  return (
    <div className="flex flex-col gap-4">
      <section>
        <SectionTitle>Locations · Population</SectionTitle>
        <ReligionStackedBars breakdown={religionBreakdown} />
        <ReligionLegend breakdown={religionBreakdown} />
      </section>
    </div>
  );
}

function ReligionStackedBars({ breakdown }: { breakdown: ReligionShare[] }) {
  const chrome = useChartChrome();
  const totalLocations = breakdown.reduce((s, r) => s + r.locationCount, 0);
  const totalPopulation = breakdown.reduce((s, r) => s + r.population, 0);

  const option = useMemo<EChartsOption>(() => {
    const locRow: Record<string, string | number> = { metric: "Locations" };
    const popRow: Record<string, string | number> = { metric: "Population" };
    for (const r of breakdown) {
      locRow[r.religion.name] = totalLocations > 0 ? (r.locationCount / totalLocations) * 100 : 0;
      popRow[r.religion.name] = totalPopulation > 0 ? (r.population / totalPopulation) * 100 : 0;
    }

    return {
      dataset: {
        source: [locRow, popRow],
        dimensions: ["metric", ...breakdown.map((r) => r.religion.name)],
      },
      grid: { left: 70, right: 0, top: 4, bottom: 4 },
      xAxis: {
        type: "value",
        max: 100,
        show: false,
      },
      yAxis: {
        type: "category",
        axisLine: { show: false },
        axisTick: { show: false },
      },
      tooltip: {
        ...chrome.tooltip,
        trigger: "axis",
        appendToBody: true,
        axisPointer: { type: "shadow" },
        formatter: (params) => {
          const arr = Array.isArray(params) ? params : [params];
          const metric = String((arr[0] as { axisValue?: string })?.axisValue ?? "");
          const isLocations = metric === "Locations";
          return arr
            .map((p) => {
              const row = breakdown.find(
                (r) => r.religion.name === (p as { seriesName?: string }).seriesName,
              );
              if (!row) return "";
              const [abs, pct] = isLocations
                ? [row.locationCount, totalLocations > 0 ? row.locationCount / totalLocations : 0]
                : [row.population, totalPopulation > 0 ? row.population / totalPopulation : 0];
              return `${escapeEChartsHtml(row.religion.name)}: ${formatInt(abs)} (${formatPercent(pct)})`;
            })
            .filter(Boolean)
            .join("<br/>");
        },
      },
      series: breakdown.map((r) => ({
        id: r.religion.key,
        name: r.religion.name,
        type: "bar",
        stack: "total",
        encode: { x: r.religion.name, y: "metric", itemId: "metric" },
        itemStyle: { color: r.colorHex },
      })),
    };
  }, [chrome, breakdown, totalLocations, totalPopulation]);

  return <EChart option={option} style={{ height: "86px", width: "100%" }} />;
}

function ReligionLegend({ breakdown }: { breakdown: ReligionShare[] }) {
  return (
    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
      {breakdown.map((row) => (
        <div key={row.religion.key} className="flex items-center gap-1.5 text-xs text-game-ink-300">
          <span className="h-2 w-2 shrink-0 rounded-sm" style={{ backgroundColor: row.colorHex }} />
          {row.religion.name}
        </div>
      ))}
    </div>
  );
}
