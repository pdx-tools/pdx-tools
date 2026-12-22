const floatFormatters = Array.from(
  { length: 5 },
  (_, n) =>
    new Intl.NumberFormat(undefined, {
      minimumFractionDigits: n,
      maximumFractionDigits: n,
    }),
);

const intFormatter = floatFormatters[0];

export function formatInt(x: number) {
  return intFormatter.format(x);
}

/** A share of a whole as a whole percent, where a sliver shows as <1%, not 0% */
export const formatShare = (x: number) => (x > 0 && x < 0.005 ? "<1%" : `${formatInt(x * 100)}%`);

export function abbreviateInt(x: number) {
  if (x < 1000) {
    return formatInt(x);
  } else if (x < 1000000) {
    return `${formatInt(x / 1000)}K`;
  } else {
    return `${formatFloat(x / 1000000, 2)}M`;
  }
}

export function formatFloat(x: number, precision?: number) {
  return floatFormatters[precision ?? 3].format(x);
}

/** A size in bytes as megabytes, such as 4.7 MB or 451 MB. */
export const formatMegabytes = (bytes: number) =>
  `${formatFloat(bytes / 1e6, bytes < 1e7 ? 1 : 0)} MB`;

export function sentenceCasing(x: string): string {
  return x.charAt(0).toUpperCase() + x.slice(1).toLowerCase();
}

export const pluralize = (noun: string, count: number, suffix = "s") =>
  `${formatInt(count)} ${noun}${count !== 1 ? suffix : ""}`;

const listFormatLong = new Intl.ListFormat(undefined, {
  style: "long",
  type: "conjunction",
});
const listFormatShort = new Intl.ListFormat(undefined, {
  style: "short",
  type: "conjunction",
});

type FormatListOptions = {
  style?: "long" | "short";
};

export function formatList(x: string[], options?: Partial<FormatListOptions>): string {
  if (x.length === 0) {
    return "(None)";
  }

  if (options?.style === "short") {
    return listFormatShort.format(x);
  } else {
    return listFormatLong.format(x);
  }
}
