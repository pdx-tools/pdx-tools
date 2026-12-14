import { QueryClient } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";

/** The great powers of the save that the worker holds. */
const worker = vi.hoisted(() => ({ greatPowers: ["FRA"] }));
vi.mock("@/features/eu4/worker/getEu4Worker", () => ({
  getEu4Worker: () => ({
    eu4ChartCountries: async () => ({ tags: [...worker.greatPowers], left_out: [] }),
  }),
}));
vi.mock("@/features/eu4/analysis/analysisClient", () => ({ eu4Analysis: {} }));
import type { CountryMatcher } from "@/features/eu4/types/models";
import { chartCountriesQuery } from "./queries";

it("reads the chart's countries again from a newer save", async () => {
  const client = new QueryClient();
  const greatPowers = { players: "none", ai: "great", subcontinents: [], include: [] };
  const filter = greatPowers as unknown as CountryMatcher;
  const first = await client.fetchQuery(chartCountriesQuery("c", 1, filter));
  expect(first.tags).toEqual(["FRA"]);
  // The watch reached a later year, where others rank as great powers.
  worker.greatPowers = ["GBR"];
  const later = await client.fetchQuery(chartCountriesQuery("c", 2, filter));
  expect(later.tags).toEqual(["GBR"]);
});
