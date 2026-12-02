import {
  formatCount,
  formatExactAmount,
  formatExactCount,
  formatExactPercent,
  formatExactPerMillion,
  formatExactShare,
  formatMetric,
  formatPercent,
  formatPerMillion,
  formatShare,
} from "../numberFormatting";
import { ExactValue } from "./ExactValue";

/** A building or RGO level: 17 stays 17, and a mean is 16.5 */
function formatLevel(x: number): string {
  return Number.isInteger(x) ? formatCount(x) : formatMetric(x);
}

const FORMS = {
  metric: { text: formatMetric, exact: formatExactAmount },
  level: { text: formatLevel, exact: formatExactAmount },
  count: { text: formatCount, exact: formatExactCount },
  percent: { text: formatPercent, exact: formatExactPercent },
  /** A share where small ones differ, such as a pop type's share of a market */
  share: { text: formatShare, exact: formatExactShare },
  /** A value per 1,000,000 people */
  perMillion: { text: formatPerMillion, exact: formatExactPerMillion },
};

export type FigureForm = keyof typeof FORMS;

/** The text of a figure, for a place that cannot hold the component, such as a chart */
export function figureText(value: number, form: FigureForm = "metric"): string {
  return FORMS[form].text(value);
}

/** The full value behind a figure's text, if the text hides one */
export function figureExact(value: number, form: FigureForm = "metric"): string | undefined {
  return FORMS[form].exact(value);
}

/** A number in the form of its kind, with the full value behind it if the form hides one */
export function Figure({
  value,
  form = "metric",
  prefix = "",
  suffix = "",
}: {
  value: number;
  form?: FigureForm;
  prefix?: string;
  suffix?: string;
}) {
  const { text, exact } = FORMS[form];
  const full = exact(value);
  return (
    <ExactValue exact={full === undefined ? undefined : `${prefix}${full}${suffix}`}>
      {prefix}
      {text(value)}
      {suffix}
    </ExactValue>
  );
}
