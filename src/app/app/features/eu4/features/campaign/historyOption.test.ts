import { describe, expect, it } from "vitest";
import { dayNumber } from "@/features/timeline/date";
import { saveLabels, valueScale } from "./history";
import {
  historyOption,
  isNoisy,
  lineSeriesIds,
  nearestColumn,
  palettes,
  plotMap,
  strength,
} from "./historyOption";
import type { ChartLine, HistoryOptionInput, LineRole } from "./historyOption";
import { timeTicks } from "./timeTicks";

const year = (y: number, month = 1, day = 1) => dayNumber({ year: y, month, day });
const days = [
  year(1502, 8, 2),
  year(1526, 4, 18),
  year(1547, 6, 9),
  year(1580, 10, 21),
  year(1602, 3, 16),
];

const line = (key: string, values: (number | null)[], role: LineRole = "plain"): ChartLine => ({
  key,
  values,
  colors: values.map((v) => (v === null ? null : "#1144cc")),
  names: values.map((v) => (v === null ? null : key)),
  tags: values.map((v) => (v === null ? null : key)),
  changes: [],
  role,
  back: false,
});

const scale = valueScale(0, 2200, true);
const map = plotMap({ left: 46, top: 22, width: 482, height: 360 }, [days[0], days.at(-1)!], scale);
const input = (
  lines: ChartLine[],
  extra: Partial<HistoryOptionInput> = {},
): HistoryOptionInput => ({
  days,
  lines,
  world: false,
  selected: days.length - 1,
  waiting: -1,
  open: -1,
  map,
  slider: false,
  zoomed: false,
  sparse: true,
  long: (gap) => gap > 5 * 365,
  xLabels: { kind: "saves", columns: [0, 1, 2, 3, 4], label: String },
  palette: palettes.light,
  dark: false,
  tick: String,
  font: "sans-serif",
  height: 440,
  ...extra,
});

type Series = { id: string; data: unknown[]; silent?: boolean; lineStyle?: { type?: unknown } };
const seriesOf = (option: ReturnType<typeof historyOption>) => option.series as Series[];
const points = (series: Series) =>
  series.data.map((x) => (Array.isArray(x) ? x : (x as { value: unknown[] }).value));

describe("historyOption", () => {
  const france = line("FRA", [820, 878, 1162, 1361, 1648], "subject");
  const britain = line("ENG>GBR", [594, 873, 922, 1973, 2017]);

  it("shades the watched session only when the view reaches it", () => {
    const ids = (extra: Partial<HistoryOptionInput>) =>
      seriesOf(historyOption(input([france], extra))).map((x) => x.id);
    expect(ids({ session: days[3] })).toContain("session");
    // Zoomed to the first saves, the session starts past the view's end.
    const early = plotMap(
      { left: 46, top: 22, width: 482, height: 360 },
      [days[0], days[1]],
      scale,
    );
    expect(ids({ session: days[3], map: early, selected: 1 })).not.toContain("session");
  });

  it("keeps one series order and count whatever is selected or pinned, and names each line's series", () => {
    const rest = seriesOf(historyOption(input([france, britain])));
    const pinned = seriesOf(
      historyOption(input([france, { ...britain, role: "compared" }], { selected: 2 })),
    );
    expect(pinned.map((x) => x.id)).toEqual(rest.map((x) => x.id));
    for (const key of ["FRA", "ENG>GBR"])
      expect(lineSeriesIds(key).every((id) => rest.some((x) => x.id === id))).toBe(true);
    expect(new Set(rest.map((x) => x.id)).size).toBe(rest.length);
    // The chart draws its own hover, so no series takes pointer events.
    expect(rest.every((x) => x.silent)).toBe(true);
  });

  it("bolds only a save's label, not a time tick on the selected save's day", () => {
    const { label } = timeTicks(days[0], days.at(-1)!);
    const option = historyOption(
      input([france], { xLabels: { kind: "ticks", days: [days[3], days[4]], label } }),
    );
    const { axisLabel } = option.xAxis as {
      axisLabel: { customValues: number[]; formatter: (day: number) => string };
    };
    expect(axisLabel.customValues.map(axisLabel.formatter).join()).not.toContain("{b|");
  });

  it("labels saves by year, and by month too where two share a year", () => {
    const labels = (at: number[]) => {
      const scaled = plotMap(
        { left: 46, top: 22, width: 482, height: 360 },
        [at[0], at.at(-1)!],
        scale,
      );
      const selected = at.length - 1;
      const { kept, label } = saveLabels(at, at.map(scaled.x), selected);
      const flat = line(
        "FRA",
        at.map(() => 1),
      );
      const option = historyOption(
        input([flat], {
          days: at,
          map: scaled,
          selected,
          xLabels: { kind: "saves", columns: kept, label },
        }),
      );
      const { axisLabel } = option.xAxis as {
        axisLabel: { customValues: number[]; formatter: (day: number) => string };
      };
      return axisLabel.customValues.map(axisLabel.formatter);
    };
    expect(labels(days)).toEqual(["1502", "1526", "1547", "1580", "{b|1602}"]);
    // A watched game's monthly autosaves of one year.
    const monthly = [2, 3, 4, 5, 6, 7, 8, 9].map((month) => year(1445, month, 1));
    expect(labels(monthly)).toEqual([
      "1445 Feb",
      "1445 Mar",
      "1445 Apr",
      "1445 May",
      "1445 Jun",
      "1445 Jul",
      "1445 Aug",
      "{b|1445 Sep}",
    ]);
  });

  it("keeps every solid point at a save and dots each join over five years", () => {
    const series = seriesOf(historyOption(input([britain])));
    const past = series.find((x) => x.id === "a:ENG>GBR")!;
    for (const point of points(past)) expect(days).toContain(point[0]);
    // Every join here spans over five years: the solid line is only its dots.
    expect(points(past).filter((p) => p[1] === null)).toHaveLength(4);
    // Each join runs between its two saves, and a null ends it at the later one.
    const join = (i: number) => [
      [days[i], britain.values[i]],
      [days[i + 1], britain.values[i + 1]],
      [days[i + 1], null],
    ];
    expect(points(series.find((x) => x.id === "d:ENG>GBR")!)).toEqual([0, 1, 2, 3].flatMap(join));
  });

  it("keeps a line whole past the selected save that waits for its figures", () => {
    const drawn = (waiting: number) =>
      seriesOf(
        historyOption(
          input([line("FRA", [820, 878, null, 1361, 1648])], {
            selected: 2,
            waiting,
            long: () => false,
          }),
        ),
      );
    const ends = (id: string) => points(drawn(2).find((x) => x.id === id)!).map((p) => p[0]);
    expect(ends("a:FRA")).toEqual([days[0], days[1]]);
    expect(ends("f:FRA")).toEqual([days[1], days[3], days[4]]);
    // A save that is read, without the country, breaks the line.
    expect(points(drawn(-1).find((x) => x.id === "f:FRA")!)[0]).toEqual([days[2], null]);
  });
});

it("keeps a switch on a saved date in that save's color, and recolors inside a dotted join at the next save", () => {
  const pieces = (day: number) => {
    const option = historyOption(
      input([
        { ...line("CAS>SPA", [500, 600, 700, 800, 900]), changes: [{ day, color: "#ffcc00" }] },
      ]),
    ) as { visualMap: { pieces: { gte: number; lt: number }[] }[] };
    return option.visualMap[0].pieces.map((x) => x.gte);
  };
  // On the 1526 save itself: the cut is there.
  expect(pieces(days[1])).toContain(days[1]);
  // Inside the long 1526 to 1547 join: the cut moves to 1547.
  expect(pieces(year(1530))).toContain(days[2]);
});

describe("strength", () => {
  const dense = {
    sparse: false,
    noisy: false,
    crowded: false,
    pitch: 6,
    anySubject: true,
    world: false,
  };

  it("leads with the followed line and steps the others back where the figure is busy", () => {
    const plain = strength("plain", false, dense);
    expect(strength("subject", false, dense).width).toBeGreaterThan(plain.width);
    // Past the selected save, and among crowded lines.
    expect(strength("plain", true, dense).join).toBeLessThan(plain.join);
    expect(strength("plain", false, { ...dense, crowded: true }).width).toBeLessThan(plain.width);
    // A noisy figure: the dots lead and the joins step back.
    const noisy = strength("plain", false, { ...dense, noisy: true });
    expect(noisy.dot).toBeGreaterThan(plain.dot);
    expect(noisy.join).toBeLessThan(plain.join);
    // Sparse saves: rivals step back behind a followed country, and stay readable without one.
    const sparse = { ...dense, sparse: true };
    expect(strength("plain", false, sparse).width).toBeLessThan(
      strength("plain", false, { ...sparse, anySubject: false }).width,
    );
  });

  it("dots each save and drops rivals' dots when saves are dense, as in the ledger's density cases", () => {
    const radius = (role: LineRole, saves: number) =>
      strength(role, false, { ...dense, pitch: 500 / saves }).radius;
    expect(radius("plain", 2)).toBeGreaterThan(0);
    expect(radius("subject", 82)).toBeGreaterThan(0);
    expect(radius("plain", 319)).toBe(0);
    expect(radius("subject", 319)).toBe(0);
  });

  it("calls a figure noisy when it reverses at over a quarter of its saves", () => {
    expect(isNoisy([line("a", [1, 5, 2, 6, 3])])).toBe(true);
    expect(isNoisy([line("a", [1, 2, 3, 4, 5])])).toBe(false);
  });
});

it("finds the nearest save among those in view", () => {
  expect(nearestColumn(days, year(1560))).toBe(2);
  expect(nearestColumn(days, year(1560), [year(1570), year(1610)])).toBe(3);
});

describe("the rendered chart", () => {
  it("draws each save where the plot mapping puts it, the overlay's only source of position", async () => {
    const { init } = await import("@/components/viz/echartsCore");
    const { use } = await import("echarts/core");
    const { SVGRenderer } = await import("echarts/renderers");
    use(SVGRenderer);
    const france = line("FRA", [820, 878, 1162, 1361, 1648], "subject");
    const option = historyOption(input([france], { sparse: false, long: () => false }));
    const chart = init(null, null, { renderer: "svg", ssr: true, width: 800, height: 440 });
    chart.setOption(option);
    const svg = chart.renderToSVGString();
    chart.dispose();
    // The dots of the earlier part of the line ("a:FRA", the fifth series) carry their centers.
    const index = (option.series as Series[]).findIndex((x) => x.id === "a:FRA");
    const centers = [
      ...svg.matchAll(/transform="matrix\(([^)]*)\)"[^>]*ecmeta_series_index="(\d+)"/g),
    ]
      .filter((m) => Number(m[2]) === index)
      .map((m) => m[1].split(",").map(Number).slice(4));
    expect(centers).toHaveLength(days.length);
    centers.forEach(([x, y], i) => {
      expect(x).toBeCloseTo(map.x(days[i]), 0);
      expect(y).toBeCloseTo(map.y(france.values[i]!), 0);
    });
  });
});
