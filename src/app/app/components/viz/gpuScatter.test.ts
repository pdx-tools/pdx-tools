import { describe, expect, it } from "vitest";
import type { EChartsOption } from "./EChart";
import { easeChartUpdate } from "./chartMotion";
import { findScatterSeriesIndex, gpuScatterOption } from "./gpuScatter";

describe("easeChartUpdate", () => {
  it("eases monotonically from 0 to 1", () => {
    expect(easeChartUpdate(0)).toBe(0);
    expect(easeChartUpdate(0.5)).toBe(0.5);
    expect(easeChartUpdate(1)).toBe(1);
    expect(easeChartUpdate(0.25)).toBeLessThan(0.25);
    expect(easeChartUpdate(0.75)).toBeGreaterThan(0.75);
  });
});

describe("gpuScatterOption", () => {
  it("finds a single Cartesian scatter series even after reference line series", () => {
    const multi: EChartsOption = {
      series: [
        {
          type: "line",
          data: [
            [0, 0],
            [10, 10],
          ],
        },
        { type: "scatter", data: [{ id: 1, name: "France", value: [5, 5] }] },
      ],
    };
    expect(findScatterSeriesIndex(multi)).toBe(1);
    expect(
      findScatterSeriesIndex({
        series: [
          { type: "scatter", data: [] },
          { type: "scatter", data: [] },
        ],
      }),
    ).toBe(-1);
  });

  it("preserves reference series order, strips label-series dot opacity, and remaps callbacks", () => {
    const layoutCalls: number[] = [];
    const formatterCalls: number[] = [];
    const sizeCalls: number[] = [];
    const option: EChartsOption = {
      series: [
        {
          type: "line",
          id: "diag",
          data: [
            [0, 0],
            [100, 100],
          ],
        },
        {
          type: "scatter",
          id: "countries",
          symbolSize: (_val, params) => {
            sizeCalls.push(params.dataIndex);
            return 10 + params.dataIndex;
          },
          data: [
            { id: 1, name: "A", value: [1, 2], label: { show: false } },
            {
              id: 2,
              name: "B",
              value: [3, 4],
              label: { show: true },
              itemStyle: { color: "#ff0000", opacity: 1, borderWidth: 1 },
            },
            { id: 3, name: "C", value: [5, 6], label: { show: false } },
            {
              id: 4,
              name: "D",
              value: [7, 8],
              label: { show: true },
              itemStyle: { color: "#00ff00", opacity: 1, borderWidth: 1 },
            },
          ],
          label: {
            formatter: (params) => {
              const p = params as { dataIndex: number };
              formatterCalls.push(p.dataIndex);
              return `dot-${p.dataIndex}`;
            },
          },
          labelLayout: (params) => {
            layoutCalls.push(params.dataIndex ?? -1);
            return { x: 0, y: 0 };
          },
        },
      ],
    };

    const next = gpuScatterOption(option);
    const series = Array.isArray(next.series) ? next.series : [];
    expect(series).toHaveLength(3);
    expect(series[0]).toMatchObject({ type: "line", id: "diag" });
    expect(series[1]).toMatchObject({
      type: "scatter",
      id: "countries",
      symbol: "none",
      silent: true,
      animation: false,
    });

    const labelSeries = series[2] as {
      id: string;
      zlevel: number;
      animationDuration: number;
      data: Array<{ id: number; itemStyle: { opacity: number; borderWidth: number } }>;
      symbolSize: (val: unknown, params: { dataIndex: number }) => number;
      label: { formatter: (params: { dataIndex: number }) => string };
      labelLayout: (params: { dataIndex: number }) => unknown;
    };
    expect(labelSeries.id).toBe("countries/labels");
    expect(labelSeries.zlevel).toBe(1);
    expect(labelSeries.animationDuration).toBe(0);
    expect(labelSeries.data.map((d) => d.id)).toEqual([2, 4]);
    expect(labelSeries.data[0]?.itemStyle).toMatchObject({ opacity: 0, borderWidth: 0 });

    expect(labelSeries.symbolSize([3, 4], { dataIndex: 0 })).toBe(11);
    expect(labelSeries.symbolSize([7, 8], { dataIndex: 1 })).toBe(13);
    expect(sizeCalls).toEqual([1, 3]);

    expect(labelSeries.label.formatter({ dataIndex: 0 })).toBe("dot-1");
    expect(labelSeries.label.formatter({ dataIndex: 1 })).toBe("dot-3");
    expect(formatterCalls).toEqual([1, 3]);

    labelSeries.labelLayout({ dataIndex: 0 });
    labelSeries.labelLayout({ dataIndex: 1 });
    expect(layoutCalls).toEqual([1, 3]);
  });
});
