import type { GameTheme } from "@/components/GameThemeProvider";
import { currentColorScheme, useColorScheme } from "@/components/atlas/colorScheme";
import type { ColorScheme } from "@/components/atlas/colorScheme";

/**
 * The atlas tokens a chart draws with, as `<html>` resolves them. A canvas
 * cannot read CSS custom properties, so the options that draw it read them
 * here, as the map does.
 */
function readChrome() {
  const style = getComputedStyle(document.documentElement);
  const token = (name: string) => style.getPropertyValue(`--${name}`).trim();
  return {
    ink: {
      /** Values and axis names: the page's ink. */
      primary: token("ink"),
      /** All chart text: ink-2. */
      tick: token("ink-2"),
      /** Non-text annotations and in-plot metadata: the edge. */
      muted: token("edge"),
      /** The inset's paper. */
      surface: token("paper-2"),
      /** The selected mark: ink, which only the active state takes. */
      selection: token("ink"),
    },
    /**
     * A magnitude. The series identifies nothing on the map, so it takes no
     * data color, and a mid grey stays quieter than those.
     */
    mark: token("mark"),
    /** The grid line at a tick */
    grid: token("hair"),
  };
}

type ChartChrome = ReturnType<typeof readChrome>;

/**
 * What ECharts gives each chart of an atlas: one text style, since a canvas does not
 * inherit the page's font, and the grid lines of a value axis.
 */
function atlasChartTheme({ ink, grid }: ChartChrome) {
  const text = {
    color: ink.tick,
    fontFamily: '"Sofia Sans", system-ui, "Segoe UI", sans-serif',
    fontSize: 12,
    fontWeight: 400,
  };
  return {
    textStyle: text,
    valueAxis: {
      axisLabel: text,
      splitLine: { lineStyle: { color: grid, type: "solid", width: 1 } },
    },
  };
}

/** Each scheme's chrome and theme, read the first time the page shows it. */
const READ = new Map<ColorScheme, { chrome: ChartChrome; theme: object }>();

/** Those of the scheme that the page shows. Charts draw in the browser only, so there is a page. */
function read() {
  const scheme = currentColorScheme();
  let found = READ.get(scheme);
  if (!found) {
    const chrome = readChrome();
    found = { chrome, theme: atlasChartTheme(chrome) };
    READ.set(scheme, found);
  }
  return found;
}

/** The colors of an atlas chart in the scheme the page shows. An option built from them depends on them. */
export function useChartChrome(): ChartChrome {
  useColorScheme();
  return read().chrome;
}

/**
 * The ECharts theme of a page in the scheme it shows. A page that is no atlas
 * gets none, so its charts do not change.
 */
export function useChartTheme(theme: GameTheme | undefined): object | undefined {
  useColorScheme();
  return theme === "atlas" ? read().theme : undefined;
}
