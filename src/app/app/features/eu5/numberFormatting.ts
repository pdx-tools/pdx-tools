function numberFormat(options: Intl.NumberFormatOptions) {
  return new Intl.NumberFormat(undefined, { signDisplay: "negative", ...options });
}

const fixedFormatters = [0, 1, 2].map((digits) =>
  numberFormat({ minimumFractionDigits: digits, maximumFractionDigits: digits }),
);
const percentFormatter = numberFormat({
  style: "percent",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const rateFormatter = numberFormat({
  style: "percent",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: "exceptZero",
});
const tickFormatter = numberFormat({ maximumSignificantDigits: 3 });
const percentTickFormatter = numberFormat({ style: "percent", maximumSignificantDigits: 3 });
const exactFormatter = numberFormat({ maximumFractionDigits: 2 });
const exactPercentFormatter = numberFormat({ style: "percent", maximumFractionDigits: 2 });
const shareFormatter = numberFormat({
  style: "percent",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const traceShareFormatter = numberFormat({ style: "percent", maximumSignificantDigits: 2 });
const traceFormatter = numberFormat({ maximumSignificantDigits: 2 });

/**
 * `from` is where a figure takes the unit: the least value that one decimal of
 * it rounds to 1,000 of the unit under it, so 999,960 is 1.0M. Thousands wait
 * for five digits, so 2,909 stays whole.
 */
const COMPACT_UNITS = [
  { size: 1_000_000_000, from: 999_950_000, suffix: "B" },
  { size: 1_000_000, from: 999_950, suffix: "M" },
  { size: 1_000, from: 9_999.5, suffix: "K" },
] as const;

/** The decimals of an amount without a unit: four digits have none */
const amountDigits = (x: number) => (Math.abs(x) >= 999.95 ? 0 : 1);

/**
 * An amount in a list or a stat line: one decimal under 1,000, none up to
 * 10,000 and then a unit, for example 72.2, 958.0, 2,909, 14.3K, 22.9M.
 */
export function formatMetric(x: number): string {
  const abs = Math.abs(x);
  // A value that rounds to zero is not zero, so it does not read "0.0".
  if (abs > 0 && abs < 0.05) return `${x < 0 ? "-" : ""}<${fixedFormatters[1].format(0.1)}`;
  const unit = COMPACT_UNITS.find((u) => abs >= u.from);
  return unit ? `${formatFixed(x / unit.size, 1)}${unit.suffix}` : formatFixed(x, amountDigits(x));
}

/**
 * A tick on a chart's axis: the form of `formatMetric` with no zeros at the
 * end, because a tick is a round number. For example 0.5, 20, 5,000, 10M.
 */
export function formatTick(x: number): string {
  const unit = COMPACT_UNITS.find((u) => Math.abs(x) >= u.from);
  return `${tickFormatter.format(unit ? x / unit.size : x)}${unit?.suffix ?? ""}`;
}

/** A tick on a percent axis, from a ratio: 50%, 12.5% */
export function formatPercentTick(ratio: number): string {
  return percentTickFormatter.format(ratio);
}

/** A count: an integer under 10,000 (no 958.0), then the form of `formatMetric` */
export function formatCount(x: number): string {
  const rounded = Math.round(x);
  return Math.abs(rounded) >= 1_000 ? formatMetric(rounded) : formatFixed(rounded, 0);
}

/**
 * An amount in one column of a sortable table: a fixed number of decimals, so
 * that the place values align down the column. A narrow list uses `formatMetric`.
 */
export function formatFixed(x: number, digits: 0 | 1 | 2): string {
  return fixedFormatters[digits].format(x);
}

/**
 * A share or a ratio from 0 to 1 as a percent: one decimal in each list, table
 * and chart. A small value that is not zero reads "<0.1%" and never "0.0%".
 */
export function formatPercent(ratio: number): string {
  const abs = Math.abs(ratio);
  if (abs > 0 && abs < 0.001) return `${ratio < 0 ? "-" : ""}<${percentFormatter.format(0.001)}`;
  return percentFormatter.format(ratio);
}

/**
 * A share of a whole from 0 to 1, where shares under 1% differ: two decimals,
 * so 0.46% and 0.44% do not both read 0.5%. A trace reads "<0.01%" and none "0%".
 */
export function formatShare(ratio: number): string {
  if (ratio === 0) return "0%";
  if (Math.abs(ratio) < 0.00005) return `<${shareFormatter.format(0.0001)}`;
  return shareFormatter.format(ratio);
}

/** The full value of a share, if it is a trace */
export function formatExactShare(ratio: number): string | undefined {
  return ratio !== 0 && Math.abs(ratio) < 0.00005 ? traceShareFormatter.format(ratio) : undefined;
}

/** The decimals of a value per 1M: none from 100, one under */
const perMillionDigits = (x: number) => (Math.abs(Number(x.toFixed(1))) >= 100 ? 0 : 1);

/**
 * A value per 1,000,000 people: a whole number from 100 ("1,071"), one decimal
 * under ("7.4"). A trace reads "<0.1" and none "0".
 */
export function formatPerMillion(x: number): string {
  if (x === 0) return "0";
  if (Math.abs(x) < 0.05) return `${x < 0 ? "-" : ""}<${fixedFormatters[1].format(0.1)}`;
  return formatFixed(x, perMillionDigits(x));
}

/** The full value of a value per 1M, if its figure hides one */
export function formatExactPerMillion(x: number): string | undefined {
  // A trace reads "<0.1", which hides its value.
  if (x !== 0 && Math.abs(x) < 0.05) return traceFormatter.format(x);
  const rounded = Number(x.toFixed(2));
  const shown = x !== 0 && Number(rounded.toFixed(perMillionDigits(x))) === rounded;
  return x === 0 || shown ? undefined : formatExact(x);
}

/** A rank, such as #16, and =#1 when other countries share it */
export function formatRank(rank: number, tied = 1): string {
  return `${tied > 1 ? "=" : ""}#${formatFixed(rank, 0)}`;
}

/** A yearly rate, such as growth: two decimals, because its values are small, and a sign. */
export function formatRate(ratio: number): string {
  return rateFormatter.format(ratio);
}

/** The full value behind a compact figure, such as 12,073.9 behind 12.1K */
export function formatExact(x: number): string {
  const abs = Math.abs(x);
  // A value that rounds to zero is not zero, so it does not read "0".
  if (abs > 0 && abs < 0.005) return `${x < 0 ? "-" : ""}<${exactFormatter.format(0.01)}`;
  return exactFormatter.format(x);
}

/** True if a figure with these decimals, and no unit, loses nothing of `formatExact` */
function showsInFull(x: number, digits: number): boolean {
  const rounded = Number(x.toFixed(2));
  return Math.abs(rounded) < 9_999.5 && Number(rounded.toFixed(digits)) === rounded;
}

/** A value that a figure rounds to zero, although it is not zero */
const isTiny = (x: number) => x !== 0 && Math.abs(x) < 0.005;

/** The full value of an amount, such as 12,073.9 behind 12.1K, if a compact figure hides one */
export function formatExactAmount(x: number): string | undefined {
  return !isTiny(x) && showsInFull(x, amountDigits(x)) ? undefined : formatExact(x);
}

/** The full value of a count, such as 958.4 behind 958, if a compact figure hides one */
export function formatExactCount(x: number): string | undefined {
  return !isTiny(x) && showsInFull(x, 0) ? undefined : formatExact(x);
}

/** The full value of a ratio from 0 to 1, such as 73.21% behind 73.2%, if a compact figure hides one */
export function formatExactPercent(ratio: number): string | undefined {
  const percent = ratio * 100;
  if (isTiny(percent)) return `${ratio < 0 ? "-" : ""}<${exactPercentFormatter.format(0.0001)}`;
  return showsInFull(percent, 1) ? undefined : exactPercentFormatter.format(ratio);
}
