import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { dayNumber } from "@/lib/gameDate";
import type * as HistoryPickerModule from "../../history/HistoryPicker";
import type { CampaignSaves } from "../../history/useCampaignSeries";
import type { Tables } from "../../tables";
import type { Power } from "./figures";
import { RankHistory } from "./RankHistory";

const mocks = vi.hoisted(() => ({
  saves: null as CampaignSaves | null,
  kept: new Map<string, unknown>(),
  queryReply: { snapshotIds: [] as string[], result: {} as Record<string, unknown> },
  lastQueries: null as Record<string, unknown> | null,
  pickerItems: [] as { id: number; name: string }[],
}));

vi.mock("../../history/HistoryPicker", async (original) => {
  const mod = await original<typeof HistoryPickerModule>();
  return {
    ...mod,
    HistoryPicker: (props: Parameters<typeof mod.HistoryPicker>[0]) => {
      mocks.pickerItems = props.items.map(({ id, name }) => ({ id, name }));
      return mod.HistoryPicker(props);
    },
  };
});

vi.mock("../../history/useCampaignSeries", () => ({
  useCampaignSaves: () => mocks.saves,
  useCampaignQuery: (_saves: CampaignSaves, queries: Record<string, unknown>) => {
    mocks.lastQueries = queries;
    return mocks.queryReply;
  },
}));
vi.mock("../../store", () => ({ useEu5PlaythroughName: () => "Campaign" }));
vi.mock("../../components/flags/Eu5Flag", () => ({ Eu5Flag: () => null }));
vi.mock("../../components/icons/Eu5Icon", () => ({ Eu5Icon: () => null }));
vi.mock("@/components/viz", () => ({ EChart: () => null }));
vi.mock("@/components/viz/echartsTheme", () => ({
  useChartChrome: () => ({ ink: { primary: "#000" }, mark: "#888" }),
}));
vi.mock("@/components/panel/nav", async (original) => ({
  ...(await original<object>()),
  useKept: (name: string, initial: unknown) => [mocks.kept.get(name) ?? initial, vi.fn()] as const,
}));
vi.mock("../../panel/nav", async (original) => ({
  ...(await original<object>()),
  useOpen: () => ({ country: vi.fn(), location: vi.fn(), market: vi.fn(), good: vi.fn() }),
}));

const twoSaves = (): CampaignSaves => ({
  selection: { campaignId: "c1", generation: 1, ids: ["s1", "s2"] },
  dates: {
    s1: dayNumber({ year: 1400, month: 1, day: 1 }),
    s2: dayNumber({ year: 1450, month: 1, day: 1 }),
  },
  snapshots: {},
});

const countries = {
  id: Uint32Array.of(10, 20),
  refs: [
    { country: { key: 0, name: "France" }, flag: "", colorHex: "#0055aa", anchorLocationIdx: 0 },
    { country: { key: 1, name: "Castile" }, flag: "", colorHex: "#ccaa00", anchorLocationIdx: 1 },
  ],
  former: [],
} as unknown as Tables["countries"];

const powers: Power[] = [
  { row: 0, name: "France", rank: 1, isGreatPower: true } as Power,
  { row: 1, name: "Castile", rank: 2, isGreatPower: true } as Power,
];

/** Where the lines across the small plots are, in percent of the height from the top */
const linesAcross = (html: string) =>
  Array.from(html.matchAll(/style="top:([-\d.]+)%"/g), ([, top]) => Number(top));

beforeEach(() => {
  mocks.saves = twoSaves();
  mocks.kept.clear();
  mocks.lastQueries = null;
  mocks.pickerItems = [];
});

it("shows world great power ranks with compare picker and CSV export", () => {
  mocks.queryReply = {
    snapshotIds: ["s1", "s2"],
    result: {
      catalog: {
        countries: [
          { countryId: 98, tag: "AAA01" },
          { countryId: 10, tag: "FRA" },
          { countryId: 20, tag: "CAS" },
          { countryId: 99, tag: "BYZ" },
        ],
        goods: [],
        markets: [],
      },
      series: [
        { key: 10, values: [2, 1] },
        { key: 20, values: [4, 2] },
      ],
    },
  };
  const html = renderToStaticMarkup(
    <RankHistory countries={countries} powers={powers} own={0} isWorld />,
  );
  expect(mocks.lastQueries?.series).toEqual({
    kind: "countrySeries",
    countryIds: [10, 20],
    metric: "greatPowerRank",
  });
  expect(mocks.pickerItems).toEqual([
    { id: 20, name: "Castile" },
    { id: 10, name: "France" },
    { id: 98, name: "AAA01" },
    { id: 99, name: "BYZ" },
  ]);
  expect(html).toContain("Great power rank since 1400");
  expect(html).toContain("France");
  expect(html).toContain("Castile");
  expect(html).toContain('aria-label="Compare countries"');
  expect(html).toContain("Export Rank CSV");
  // No country was ever 10th, so 10 has no place on this scale.
  expect(linesAcross(html)).toEqual([100, 100]);
});

it("keeps filtered countries alongside extra compare picks when scoped", () => {
  mocks.kept.set("powers:history-metric", "Income");
  mocks.kept.set("powers:history-countries", [99]);
  mocks.queryReply = {
    snapshotIds: ["s1", "s2"],
    result: {
      catalog: {
        countries: [
          { countryId: 10, tag: "FRA" },
          { countryId: 20, tag: "CAS" },
          { countryId: 99, tag: "BYZ" },
        ],
        goods: [],
        markets: [],
      },
      series: [
        { key: 10, values: [320, 600] },
        { key: 20, values: [400, 480] },
        { key: 99, values: [350, undefined] },
      ],
    },
  };
  const html = renderToStaticMarkup(
    <RankHistory countries={countries} powers={powers} own={0} isWorld={false} />,
  );
  expect(mocks.lastQueries?.series).toEqual({
    kind: "countrySeries",
    countryIds: [10, 20, 99],
    metric: "income",
  });
  expect(html).toContain("Income since 1400");
  expect(html).toContain("France");
  expect(html).toContain("Castile");
  expect(html).toContain("BYZ");
  expect(html).toContain("Compare (1)");
  // The scale has no power of ten, and its line across is still inside each plot.
  const across = linesAcross(html);
  expect(across).toHaveLength(3);
  for (const top of across) expect(top).toBeGreaterThanOrEqual(0);
  for (const top of across) expect(top).toBeLessThanOrEqual(100);
});
