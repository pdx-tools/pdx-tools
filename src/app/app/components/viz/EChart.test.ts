import { expect, it } from "vitest";
import { format } from "echarts/core";
import { escapeEChartsHtml } from "./EChart";

it("escapes as ECharts does", () => {
  const values = [
    `<img src=x onerror="alert('&')">`,
    "Côte d'Ivoire",
    1.5,
    0,
    false,
    null,
    undefined,
  ];
  for (const value of values) {
    expect(escapeEChartsHtml(value)).toBe(format.encodeHTML(value as string));
  }
});
