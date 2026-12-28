import {
  formatCount,
  formatExactAmount,
  formatExactCount,
  formatExactPercent,
  formatExactPerMillion,
  formatFixed,
  formatMetric,
  formatPercent,
  formatPercentTick,
  formatPerMillion,
  formatTick,
} from "../numberFormatting";

/**
 * How a figure reads. `percent` and `rate` (two decimals, such as a growth rate)
 * take ratios: 0.4 is 40%.
 */
export type Form =
  | "amount"
  | "count"
  | "people"
  | "ducats"
  | "price"
  | "percent"
  | "rate"
  | "perMillion"
  | "rank"
  | "year";

interface FormText {
  text: (x: number) => string;
  /** The full value behind the text, if the text hides one */
  exact: (x: number) => string | undefined;
  /** A round value, on an axis or as a limit */
  tick: (x: number) => string;
}

const amount: FormText = { text: formatMetric, exact: formatExactAmount, tick: formatTick };
const count: FormText = { text: formatCount, exact: formatExactCount, tick: formatTick };

const FORMS: Record<Form, FormText> = {
  amount,
  ducats: amount,
  count,
  people: count,
  price: { text: (x) => formatFixed(x, 2), exact: () => undefined, tick: formatTick },
  percent: { text: formatPercent, exact: formatExactPercent, tick: formatPercentTick },
  rate: {
    text: (x) => `${formatFixed(x * 100, 2)}%`,
    exact: () => undefined,
    tick: formatPercentTick,
  },
  perMillion: { text: formatPerMillion, exact: formatExactPerMillion, tick: formatTick },
  rank: {
    text: (x) => formatFixed(x, 0),
    exact: () => undefined,
    tick: (x) => formatFixed(x, 0),
  },
  year: { text: String, exact: () => undefined, tick: String },
};

const isShare = (form: Form) => form === "percent" || form === "rate";
const minus = (text: string) => text.replace("-", "\u2212");

/** A figure's text. A real zero has no decimals, so it differs from a trace. */
export function figure(value: number, form: Form): string {
  if (value === 0) return isShare(form) ? "0%" : "0";
  return minus(FORMS[form].text(value));
}

/** A change's text, with its sign. One too small to show is a zero, without a sign. */
export function change(value: number, form: Form): string {
  const text = figure(value, form);
  if (text.includes("<")) return text.replace(/^\u2212?<0\.1/, "0.0");
  return value > 0 && /[1-9]/.test(text) ? `+${text}` : text;
}

export function exactFigure(value: number, form: Form): string | undefined {
  const exact = FORMS[form].exact(value);
  return exact === undefined ? undefined : minus(exact);
}

export function tick(value: number, form: Form): string {
  return minus(FORMS[form].tick(value));
}

/** What a missing figure reads: never 0 */
export const NOT_RECORDED = "\u2013";
