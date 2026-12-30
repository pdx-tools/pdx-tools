import { expect, it } from "vitest";
import type { CountryMetric } from "@/wasm/wasm_eu5";
import { COMPARE_METRICS, countryPlots, MODE_PLOTS } from "./measures";

it("defines country plots and comparison metrics with unique labels", () => {
  const plotNames = countryPlots.map((p) => p.name);
  expect(new Set(plotNames).size).toBe(plotNames.length);
  expect(plotNames).toContain("Development");
  expect(plotNames).toContain("Wealth");
  expect(plotNames).toContain("Income");
  expect(plotNames).toContain("Population");
  expect(plotNames).toContain("Rank");

  const compareLabels = COMPARE_METRICS.map((m) => m.label);
  expect(new Set(compareLabels).size).toBe(compareLabels.length);
  expect(compareLabels[0]).toBe("Rank");
});

it("computes derived mode ratios and gaps safely with missing or zero denominators", () => {
  const values: Partial<Record<CountryMetric, (number | null)[]>> = {
    development: [100, 0, null],
    effectiveDevelopment: [40, 0, 10],
    wealth: [50, 0, null],
    tax: [30, 0, 5],
    population: [1000, 0, null],
    urbanPopulation: [250, 0, 10],
    naturalGrowth: [20, -5, null],
  };
  const read = (metric: CountryMetric, i: number) => values[metric]?.[i] ?? null;

  const [effDev] = MODE_PLOTS.stateEfficacy!;
  expect(effDev.lines[0].name).toBe("Eff. dev.");
  expect(effDev.lines[0].value(read, 0)).toBe(40);

  const [control, uncontrolled] = MODE_PLOTS.control!;
  expect(control.lines[0].value(read, 0)).toBeCloseTo(0.4);
  expect(control.lines[0].value(read, 1)).toBeNull();
  expect(control.lines[0].value(read, 2)).toBeNull();
  expect(uncontrolled.lines[0].value(read, 0)).toBe(60);
  expect(uncontrolled.lines[0].value(read, 2)).toBeNull();

  const [gap, realization] = MODE_PLOTS.unrealizedTaxBase!;
  expect(gap.lines[0].value(read, 0)).toBe(20);
  expect(realization.lines[0].value(read, 0)).toBeCloseTo(0.6);
  expect(realization.lines[0].value(read, 1)).toBeNull();

  const [urban] = MODE_PLOTS.population!;
  expect(urban.lines[0].value(read, 0)).toBeCloseTo(0.25);
  expect(urban.lines[0].value(read, 1)).toBeNull();

  const [growth, growthRate] = MODE_PLOTS.populationGrowth!;
  expect(growth.lines[0].value(read, 1)).toBe(-5);
  expect(growthRate.lines[0].value(read, 0)).toBeCloseTo(0.02);
  expect(growthRate.lines[0].value(read, 1)).toBeNull();
});
