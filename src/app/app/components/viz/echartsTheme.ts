import type { GameTheme } from "@/components/GameThemeProvider";
import { currentColorScheme, useColorScheme } from "@/components/atlas/colorScheme";
import type { ColorScheme } from "@/components/atlas/colorScheme";
import { formatTick } from "@/features/eu5/numberFormatting";

/**
 * EU5's chart palette, for both schemes. Slot order is CVD-safe; assign
 * colors in order and do not cycle.
 */
const SERIES = [
  "#1a9f99", // 1 verdigris
  "#bb5e1f", // 2 sanguine
  "#a17fda", // 3 smalt
  "#b76263", // 4 carmine
  "#6a8dce", // 5 indigo
  "#4c8d57", // 6 terre verte
  "#c178a9", // 7 madder
] as const;

/**
 * Resolve indexes from stable entity keys, not sorted positions. More than
 * seven series must be collapsed into "Other" or split into separate charts.
 */
export function seriesColor(index: number): string {
  if (!Number.isInteger(index) || index < 0 || index >= SERIES.length) {
    throw new RangeError(
      `Series index must be an integer between 0 and ${SERIES.length - 1}: ${index}`,
    );
  }
  return SERIES[index];
}

export const seriesColors: readonly string[] = SERIES;

/** Poles for two-way splits such as surplus/shortage or over/under. */
export const divergingPoles = { warm: "#bb5e1f", cool: "#6a8dce" } as const;

/**
 * The atlas tokens a chart draws with, as `<html>` resolves them while the
 * page shows a scheme. A canvas cannot read CSS custom properties, so the
 * options that draw it read them here, as the map does.
 */
function atlasTokens() {
  // A server render draws no chart, so it has no tokens to read.
  const style = typeof document === "undefined" ? null : getComputedStyle(document.documentElement);
  const token = (name: string) => style?.getPropertyValue(`--${name}`).trim() ?? "";
  return {
    paper2: token("paper-2"),
    paper3: token("paper-3"),
    ink: token("ink"),
    ink2: token("ink-2"),
    edge: token("edge"),
    rule: token("rule"),
    hair: token("hair"),
  };
}

/**
 * Four ordered categories, dark to light in one hue, evenly spaced in OKLab.
 * Each scheme takes the part of the hue that keeps every step at 3:1 on its
 * paper.
 */
const ORDINAL = {
  light: ["#005a56", "#076f6a", "#11857f", "#1a9b95"],
  dark: ["#13807a", "#1f9891", "#2ab0a9", "#35c9c2"],
} as const;

/** Diverging polarity ramps with a neutral midpoint just off the paper. */
const DIVERGING = {
  light: ["#bb5e1f", "#d58b5c", "#ebc3a6", "#e8eae7", "#bccbe6", "#93acdb", "#6a8dce"],
  dark: ["#bb5e1f", "#894d28", "#5b3b29", "#25292e", "#3d4961", "#536a94", "#6a8dce"],
} as const;

/**
 * A chart with one series that shows a magnitude. The series identifies
 * nothing on the map, so it does not take a data colour. A mid grey stays
 * quieter than the data colours and keeps the 3:1 of a mark on both
 * surfaces (3.6:1 light, 4.6:1 dark).
 */
export const neutralMark = "#8a857e";

/** The fill under a neutral line. */
export const neutralFill = "rgba(138,133,126,0.12)";

/**
 * Text in a chart: one size, one muted color, and the face of the game's
 * names and figures. A canvas does not inherit the page font.
 */
const chartFont = '"Sofia Sans", system-ui, "Segoe UI", sans-serif';
const chartFontSize = 12;

function chrome(scheme: ColorScheme) {
  const atlas = atlasTokens();
  const text = {
    color: atlas.ink2,
    fontFamily: chartFont,
    fontSize: chartFontSize,
    fontWeight: 400,
  };
  return {
    ink: {
      /** Values and axis names: the page's ink. */
      primary: atlas.ink,
      /** Bright small text and reference lines. */
      secondary: scheme === "light" ? "#3a4047" : "#c5cad0",
      /** All chart text: ink-2. */
      tick: atlas.ink2,
      /** Non-text annotations and in-plot metadata: the edge. */
      muted: atlas.edge,
      /** The inset's paper. */
      surface: atlas.paper2,
      /** Bar tracks and empty cells. */
      track: atlas.paper3,
      /** The selected mark: ink, which only the active state takes. */
      selection: atlas.ink,
    },
    text,
    /** The hairlines of a chart: a grid line at each tick, and the axis line. */
    lines: { grid: atlas.hair, axis: atlas.rule },
    /** A magnitude, which takes no data color */
    mark: neutralMark,
    /** The grid line at a tick */
    grid: atlas.hair,
    /** An outline in the surface colour, so that a label over a dot stays clear. */
    halo: { textBorderColor: atlas.paper2, textBorderWidth: 2 },
    /**
     * The edge around a dot in a game color, the same as `--game-rim`. A color
     * near the paper stays visible on the plot, and the color does not change.
     */
    rim: {
      // `--game-rim` is ink-2 at 70%: 0xb3 of 0xff
      borderColor: `${atlas.ink2}b3`,
      borderWidth: 1,
    },
    /** Tooltips: a framed paper box, as the menus are. */
    tooltip: {
      backgroundColor: atlas.paper2,
      borderColor: atlas.ink,
      borderWidth: 1,
      padding: [6, 10] as [number, number],
      textStyle: { color: atlas.ink, fontSize: chartFontSize },
      extraCssText: "border-radius: 0; box-shadow: none;",
    },
    /** A 2px surface-coloured gap so adjacent and stacked fills never fuse. */
    gap: { borderColor: atlas.paper2, borderWidth: 2 },
    /**
     * Zoom styling. Callers add the type, axis index, and orientation-specific
     * geometry. Ink is limited to the handles so a full-width slider stays quiet.
     */
    zoomSlider: {
      backgroundColor: atlas.paper3,
      borderColor: atlas.rule,
      borderRadius: 0,
      fillerColor: "rgba(127,127,127,0.08)",
      handleStyle: {
        color: atlas.paper3,
        borderColor: atlas.ink,
        borderWidth: 1,
      },
      moveHandleStyle: { color: atlas.rule },
      emphasis: {
        handleStyle: {
          color: atlas.ink,
          borderColor: atlas.ink,
          borderWidth: 1,
        },
        moveHandleStyle: { color: atlas.edge },
      },
      dataBackground: {
        lineStyle: { color: atlas.edge, width: 1, opacity: 0.5 },
        areaStyle: { color: atlas.edge, opacity: 0.15 },
      },
      selectedDataBackground: {
        lineStyle: { color: atlas.ink, width: 1, opacity: 0.6 },
        areaStyle: { color: atlas.ink, opacity: 0.12 },
      },
      textStyle: text,
    },
    /** A diverging ramp for a heatmap's visual map. */
    diverging: DIVERGING[scheme] as readonly string[],
    /** Four ordered categories, from the first to the last. */
    ordinal: ORDINAL[scheme] as readonly string[],
  };
}

export type ChartChrome = ReturnType<typeof chrome>;

/** Each scheme's chrome and theme, read the first time the page shows it. */
const READ = new Map<ColorScheme, { chrome: ChartChrome; theme: object }>();

function read(scheme: ColorScheme) {
  const cached = READ.get(scheme);
  if (cached) return cached;
  const tokens = chrome(scheme);
  const found = { chrome: tokens, theme: eu5ChartTheme(tokens) };
  // `<html>` holds the tokens of the scheme it shows. A render for another,
  // as hydration's is, reads them too, so it is not kept.
  if (scheme === currentColorScheme()) READ.set(scheme, found);
  return found;
}

/** The chrome of an EU5 chart in `scheme`: ink, text, tooltip, gaps and rims. */
function chartChrome(scheme: ColorScheme): ChartChrome {
  return read(scheme).chrome;
}

/** The chart chrome of the scheme the page shows. An option built from it depends on it. */
export function useChartChrome(): ChartChrome {
  return chartChrome(useColorScheme());
}

let measureContext: CanvasRenderingContext2D | null | undefined;

/** The width in px of a label in the chart text */
export function chartTextWidth(text: string): number {
  if (typeof document !== "undefined") {
    measureContext ??= document.createElement("canvas").getContext("2d");
  }
  if (!measureContext) return text.length * chartFontSize * 0.6;
  measureContext.font = `${chartFontSize}px ${chartFont}`;
  return measureContext.measureText(text).width;
}

function eu5ChartTheme({ text, lines }: ChartChrome) {
  const axisLine = { lineStyle: { color: lines.axis } };
  const gridLines = {
    lineStyle: { color: lines.grid, type: "solid" as const, width: 1 },
  };
  const valueAxis = {
    axisLabel: { ...text, formatter: (value: number) => formatTick(value) },
    nameTextStyle: text,
    axisLine,
    splitLine: gridLines,
  };
  return {
    textStyle: text,
    categoryAxis: { axisLabel: text, nameTextStyle: text, axisLine },
    valueAxis,
    logAxis: valueAxis,
    timeAxis: {
      axisLabel: text,
      nameTextStyle: text,
      axisLine,
      splitLine: gridLines,
    },
    legend: { textStyle: text, pageTextStyle: text },
    visualMap: { textStyle: text },
  };
}

/**
 * The ECharts theme of a game in `scheme`. EU5 charts get one text style,
 * hairline axes, and a grid line and a compact tick on each value axis. A
 * chart option can replace each part. Other games get no theme, so their
 * charts do not change.
 */
export function chartTheme(game: GameTheme | undefined, scheme: ColorScheme): object | undefined {
  return game === "eu5" ? read(scheme).theme : undefined;
}

/** The ECharts theme of a game in the scheme the page shows. */
export function useChartTheme(game: GameTheme | undefined): object | undefined {
  return chartTheme(game, useColorScheme());
}

/**
 * The name of a y axis: flat, over the top of the axis, and from the axis
 * line toward the plot. The plot needs space above it for the name.
 */
export function yAxisName(name: string, side: "left" | "right" = "left") {
  return {
    name,
    nameLocation: "end" as const,
    nameGap: 10,
    nameTextStyle: {
      align: side === "left" ? ("left" as const) : ("right" as const),
    },
  };
}
