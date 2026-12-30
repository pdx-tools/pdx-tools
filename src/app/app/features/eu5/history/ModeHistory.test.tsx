import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { Tooltip } from "@/components/Tooltip";
import { dayNumber } from "@/lib/gameDate";
import type { GoodRef, ReligionRef } from "@/wasm/wasm_eu5";
import type { Scope, Tables } from "../tables";
import { BreakdownHistory } from "./BreakdownHistory";
import { ModeHistory } from "./ModeHistory";
import type { CampaignSaves } from "./useCampaignSeries";

const mocks = vi.hoisted(() => ({
  saves: null as CampaignSaves | null,
  queryReply: { snapshotIds: [] as string[], result: {} as Record<string, unknown> },
  lastQueries: null as Record<string, unknown> | null,
}));

vi.mock("./useCampaignSeries", () => ({
  useCampaignSaves: () => mocks.saves,
  useCampaignQuery: (_saves: CampaignSaves, queries: Record<string, unknown>) => {
    mocks.lastQueries = queries;
    return mocks.queryReply;
  },
}));
vi.mock("../store", () => ({ useEu5PlaythroughName: () => "Campaign" }));
vi.mock("../components/flags/Eu5Flag", () => ({ Eu5Flag: () => null }));
vi.mock("../components/icons/Eu5Icon", () => ({ Eu5Icon: () => null }));
vi.mock("@/components/panel/MarkPlot", async (original) => ({
  ...(await original<object>()),
  nameWidth: (text: string) => text.length * 6,
}));
vi.mock("@/components/viz", () => ({ EChart: () => null }));
vi.mock("@/components/viz/echartsTheme", () => ({
  useChartChrome: () => ({ ink: { primary: "#000" }, mark: "#888" }),
}));
vi.mock("@/components/panel/nav", async (original) => ({
  ...(await original<object>()),
  useKept: (_name: string, initial: unknown) => [initial, vi.fn()] as const,
}));
vi.mock("../panel/nav", async (original) => ({
  ...(await original<object>()),
  useOpen: () => ({ country: vi.fn(), location: vi.fn(), market: vi.fn(), good: vi.fn() }),
}));
vi.mock("../panel/scope", async (original) => ({
  ...(await original<object>()),
  useOwnCountry: () => null,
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

beforeEach(() => {
  mocks.saves = null;
  mocks.lastQueries = null;
  mocks.queryReply = { snapshotIds: ["s1", "s2"], result: {} };
});

const render = (node: ReactNode) =>
  renderToStaticMarkup(<Tooltip.Provider>{node}</Tooltip.Provider>);

it("renders nothing when fewer than two campaign saves are ready", () => {
  const scope = { kind: "world" } as Scope;
  expect(render(<ModeHistory mode="development" scope={scope} countries={countries} />)).toBe("");
  expect(render(<BreakdownHistory dimension="religion" />)).toBe("");
});

it("queries worldSeries for world scope and shows ratio facts and CSV button", () => {
  mocks.saves = twoSaves();
  mocks.queryReply = {
    snapshotIds: ["s1", "s2"],
    result: {
      development: [1000, 1500],
      effectiveDevelopment: [500, 900],
    },
  };
  const html = render(
    <ModeHistory mode="development" scope={{ kind: "world" } as Scope} countries={countries} />,
  );
  expect(mocks.lastQueries).toEqual({
    development: { kind: "worldSeries", metric: "development" },
    effectiveDevelopment: { kind: "worldSeries", metric: "effectiveDevelopment" },
  });
  expect(html).toContain("Development since 1400");
  expect(html).toContain("Control");
  expect(html).toContain("60.0%");
  expect(html).toContain("was 50.0% in 1400");
  expect(html).toContain("Export Development CSV");
});

it("queries countrySeries for multi-country selection and ignores location-only scope", () => {
  mocks.saves = twoSaves();
  mocks.queryReply = {
    snapshotIds: ["s1", "s2"],
    result: {
      development: [
        { key: 10, values: [200, 300] },
        { key: 20, values: [150, 250] },
      ],
      effectiveDevelopment: [
        { key: 10, values: [100, 180] },
        { key: 20, values: [80, 150] },
      ],
    },
  };
  const multi = renderToStaticMarkup(
    <ModeHistory
      mode="stateEfficacy"
      scope={{ kind: "countries", countries: Uint32Array.of(1, 0) } as unknown as Scope}
      countries={countries}
    />,
  );
  expect(mocks.lastQueries?.development).toEqual({
    kind: "countrySeries",
    countryIds: [20, 10],
    metric: "development",
  });
  // Sorted descending by Effective Development (Castile 180 > France 150) and plotted as Eff. dev.
  expect(multi).toContain("180");
  expect(multi).not.toContain("300");
  expect(multi.indexOf("Castile")).toBeLessThan(multi.indexOf("France"));

  expect(
    renderToStaticMarkup(
      <ModeHistory
        mode="development"
        scope={{ kind: "locations" } as Scope}
        countries={countries}
      />,
    ),
  ).toBe("");
});

it("renders religion, material, and building breakdowns over campaign saves", () => {
  mocks.saves = twoSaves();
  mocks.queryReply = {
    snapshotIds: ["s1", "s2"],
    result: {
      breakdown: [
        { key: "catholic", values: [100_000, 120_000] },
        { key: "sunni", values: [80_000, 95_000] },
      ],
      population: [200_000, 240_000],
    },
  };
  const religions: ReligionRef[] = [{ key: "catholic", name: "Catholicism", colorHex: "#cccc00" }];
  const religionHtml = renderToStaticMarkup(
    <BreakdownHistory dimension="religion" religions={religions} />,
  );
  expect(mocks.lastQueries).toEqual({
    breakdown: { kind: "countryBreakdown", countryId: undefined, dimension: "religion" },
    population: { kind: "worldSeries", metric: "population" },
  });
  expect(religionHtml).toContain("Religions since 1400");
  expect(religionHtml).toContain("Catholicism");
  expect(religionHtml).toContain("#cccc00");
  expect(religionHtml).toContain("Sunni");
  expect(religionHtml).toContain("Followers");
  expect(religionHtml).toContain("% of people");

  mocks.queryReply = {
    snapshotIds: ["s1", "s2"],
    result: {
      breakdown: [{ key: "iron", values: [5, 9] }],
    },
  };
  const goods: GoodRef[] = [{ key: "iron", name: "Iron Ore", colorHex: "#666666" }];
  const materialHtml = renderToStaticMarkup(
    <BreakdownHistory dimension="material" countryId={10} goods={goods} />,
  );
  expect(mocks.lastQueries).toEqual({
    breakdown: { kind: "countryBreakdown", countryId: 10, dimension: "material" },
    population: null,
  });
  expect(materialHtml).toContain("Raw materials since 1400");
  expect(materialHtml).toContain("Iron Ore");

  mocks.queryReply = {
    snapshotIds: ["s1", "s2"],
    result: {
      breakdown: [{ key: "counting_house", values: [2, 6] }],
    },
  };
  const buildingHtml = renderToStaticMarkup(
    <BreakdownHistory
      dimension="building"
      countryId={10}
      buildings={{ kindKeys: ["counting_house"], kinds: ["Counting-House Guild"] }}
    />,
  );
  expect(mocks.lastQueries).toEqual({
    breakdown: { kind: "countryBreakdown", countryId: 10, dimension: "building" },
    population: null,
  });
  expect(buildingHtml).toContain("Building types since 1400");
  expect(buildingHtml).toContain("Counting-House Guild");
});
