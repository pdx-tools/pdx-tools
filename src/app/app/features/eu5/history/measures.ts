import type { CountryMetric, MapMode } from "@/wasm/wasm_eu5";
import type { Form } from "@/components/panel/forms";

/** A figure of each save of a campaign. */
export interface Measure<Metric> {
  name: string;
  metric: Metric;
}

/** A chart over the saves of a campaign, whose lines share its form. */
export interface CampaignPlot<Metric> {
  name: string;
  form: Form;
  lines: readonly Measure<Metric>[];
  /** What the last line is of the first, as a figure under the chart */
  ratio?: string;
}

/**
 * What a country's History offers in a campaign, after the records of the save.
 * One with the name of a record, such as "Population" or "Income", is drawn under it.
 */
export const countryPlots: readonly CampaignPlot<CountryMetric>[] = [
  {
    name: "Development",
    form: "amount",
    lines: [
      { name: "Development", metric: "development" },
      { name: "Eff. dev.", metric: "effectiveDevelopment" },
    ],
    ratio: "Control",
  },
  {
    name: "Wealth",
    form: "amount",
    lines: [
      { name: "Wealth", metric: "wealth" },
      { name: "Tax base", metric: "tax" },
    ],
    ratio: "Tax realization",
  },
  {
    name: "Income",
    form: "amount",
    lines: [{ name: "Income", metric: "income" }],
  },
  {
    name: "Population",
    form: "people",
    lines: [
      { name: "Population", metric: "population" },
      { name: "Urban", metric: "urbanPopulation" },
    ],
    ratio: "Urban",
  },
  {
    name: "Natural growth",
    form: "people",
    lines: [{ name: "Natural growth", metric: "naturalGrowth" }],
  },
  {
    name: "Buildings",
    form: "count",
    lines: [{ name: "Building levels", metric: "buildingLevels" }],
  },
  {
    name: "RGO levels",
    form: "count",
    lines: [{ name: "RGO levels", metric: "rgoLevels" }],
  },
  {
    name: "Rank",
    form: "rank",
    lines: [{ name: "Great power rank", metric: "greatPowerRank" }],
  },
];

/** Metrics available for multi-country comparison in the Political panel. */
export interface CompareMetric {
  label: string;
  metric: CountryMetric;
  form: Form;
  log?: true;
}

export const COMPARE_METRICS: readonly CompareMetric[] = [
  { label: "Rank", metric: "greatPowerRank", form: "rank" },
  { label: "Income", metric: "income", form: "amount", log: true },
  { label: "Development", metric: "development", form: "amount", log: true },
  { label: "Eff. dev.", metric: "effectiveDevelopment", form: "amount", log: true },
  { label: "Wealth", metric: "wealth", form: "amount", log: true },
  { label: "Population", metric: "population", form: "people", log: true },
  { label: "Locations", metric: "locations", form: "count" },
];

type MetricReader = (metric: CountryMetric, index: number) => number | null;

export interface ModePlotOption {
  label: string;
  form: Form;
  unit?: string;
  metrics: readonly CountryMetric[];
  lines: readonly { name: string; value: (read: MetricReader, i: number) => number | null }[];
  ratio?: { label: string; value: (read: MetricReader, i: number) => number | null };
}

const safeRatio = (n: number | null, d: number | null) =>
  n != null && d != null && d > 0 ? n / d : null;
const safeDiff = (a: number | null, b: number | null) => (a != null && b != null ? a - b : null);
const direct = (metric: CountryMetric) => (read: MetricReader, i: number) => read(metric, i);

/** Campaign history plots for each world / scoped map-mode panel. */
export const MODE_PLOTS: Partial<Record<MapMode, readonly ModePlotOption[]>> = {
  development: [
    {
      label: "Development",
      form: "amount",
      metrics: ["development", "effectiveDevelopment"],
      lines: [
        { name: "Development", value: direct("development") },
        { name: "Eff. dev.", value: direct("effectiveDevelopment") },
      ],
      ratio: {
        label: "Control",
        value: (read, i) => safeRatio(read("effectiveDevelopment", i), read("development", i)),
      },
    },
  ],
  stateEfficacy: [
    {
      label: "Effective development",
      form: "amount",
      metrics: ["development", "effectiveDevelopment"],
      lines: [
        { name: "Eff. dev.", value: direct("effectiveDevelopment") },
        { name: "Development", value: direct("development") },
      ],
      ratio: {
        label: "Control",
        value: (read, i) => safeRatio(read("effectiveDevelopment", i), read("development", i)),
      },
    },
  ],
  control: [
    {
      label: "Control",
      form: "percent",
      metrics: ["development", "effectiveDevelopment"],
      lines: [
        {
          name: "Control",
          value: (read, i) => safeRatio(read("effectiveDevelopment", i), read("development", i)),
        },
      ],
    },
    {
      label: "Uncontrolled dev.",
      form: "amount",
      metrics: ["development", "effectiveDevelopment"],
      lines: [
        {
          name: "Uncontrolled dev.",
          value: (read, i) => safeDiff(read("development", i), read("effectiveDevelopment", i)),
        },
      ],
    },
  ],
  wealth: [
    {
      label: "Wealth",
      form: "amount",
      unit: "Ducats a month",
      metrics: ["wealth", "tax"],
      lines: [
        { name: "Wealth", value: direct("wealth") },
        { name: "Tax base", value: direct("tax") },
      ],
      ratio: {
        label: "Tax realization",
        value: (read, i) => safeRatio(read("tax", i), read("wealth", i)),
      },
    },
  ],
  unrealizedTaxBase: [
    {
      label: "Tax base gap",
      form: "amount",
      unit: "Ducats a month",
      metrics: ["wealth", "tax"],
      lines: [
        {
          name: "Tax base gap",
          value: (read, i) => safeDiff(read("wealth", i), read("tax", i)),
        },
      ],
    },
    {
      label: "Tax realization",
      form: "percent",
      metrics: ["wealth", "tax"],
      lines: [
        {
          name: "Tax realization",
          value: (read, i) => safeRatio(read("tax", i), read("wealth", i)),
        },
      ],
    },
  ],
  population: [
    {
      label: "Urbanization",
      form: "percent",
      metrics: ["population", "urbanPopulation"],
      lines: [
        {
          name: "Urban population",
          value: (read, i) => safeRatio(read("urbanPopulation", i), read("population", i)),
        },
      ],
    },
  ],
  populationGrowth: [
    {
      label: "Natural growth",
      form: "people",
      metrics: ["naturalGrowth"],
      lines: [{ name: "Natural growth", value: direct("naturalGrowth") }],
    },
    {
      label: "Natural growth rate",
      form: "rate",
      metrics: ["naturalGrowth", "population"],
      lines: [
        {
          name: "Natural growth rate",
          value: (read, i) => safeRatio(read("naturalGrowth", i), read("population", i)),
        },
      ],
    },
  ],
  buildingLevels: [
    {
      label: "Levels",
      form: "count",
      metrics: ["buildingLevels"],
      lines: [{ name: "Building levels", value: direct("buildingLevels") }],
    },
    {
      label: "Employment",
      form: "people",
      metrics: ["buildingEmployment"],
      lines: [{ name: "Building employment", value: direct("buildingEmployment") }],
    },
  ],
  rgoLevel: [
    {
      label: "RGO levels",
      form: "count",
      metrics: ["rgoLevels"],
      lines: [{ name: "RGO levels", value: direct("rgoLevels") }],
    },
  ],
};
