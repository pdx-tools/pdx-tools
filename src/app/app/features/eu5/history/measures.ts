import type { CountryMetric } from "@/wasm/wasm_eu5";
import type { Form } from "../panel/forms";

/** A figure of each save of a campaign. */
interface Measure<Metric> {
  name: string;
  metric: Metric;
}

/** A chart over the saves of a campaign, whose lines share its form. */
export interface CampaignPlot<Metric> {
  name: string;
  form: Form;
  lines: readonly Measure<Metric>[];
}

/**
 * What a country's History offers in a campaign, after the records of the save.
 * One with the name of a record, such as "Population", is drawn under it.
 */
export const countryPlots: readonly (CampaignPlot<CountryMetric> & {
  /** What the last line is of the first, as a figure under the chart */
  ratio?: string;
})[] = [
  {
    name: "Development",
    form: "amount",
    lines: [
      { name: "Development", metric: "development" },
      { name: "Eff. dev.", metric: "effectiveDevelopment" },
    ],
    ratio: "Control",
  },
];
