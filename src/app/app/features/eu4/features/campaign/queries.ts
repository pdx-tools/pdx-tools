import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { analysisQuery } from "@/features/campaign/analysis/analysisQuery";
import type { AnalysisSelection } from "@/features/campaign/analysis/selection";
import type { Batch, TypesOf } from "@/features/campaign/analysis/session";
import { eu4Analysis } from "@/features/eu4/analysis/analysisClient";
import { getEu4Worker } from "@/features/eu4/worker/getEu4Worker";
import { captureException } from "@/lib/captureException";
import { getErrorMessage } from "@/lib/getErrorMessage";
import type { CountryMatcher } from "@/features/eu4/types/models";
import type { Eu4AnalysisStore, ProvincePlace } from "@/wasm/wasm_eu4";
import { laneWars } from "./wars";
import type { LaneWar } from "./wars";

/** The most countries that a filter gives a chart. */
const COUNTRY_LIMIT = 20;

/** Asked once a session or a save, and let go soon after nothing shows them. */
const kept = { staleTime: Infinity, gcTime: 30_000, retry: false } as const;

/** Named queries of the campaign's snapshots, in one round trip. */
export const eu4AnalysisQuery = <B extends Batch<TypesOf<Eu4AnalysisStore>>>(
  selection: AnalysisSelection,
  queries: B,
) => analysisQuery(eu4Analysis, selection, queries);

/** Run named queries on the selected snapshots. This suspends until they answer. */
export function useCampaignQuery<B extends Batch<TypesOf<Eu4AnalysisStore>>>(
  selection: AnalysisSelection,
  queries: B,
) {
  return useSuspenseQuery(eu4AnalysisQuery(selection, queries)).data;
}

/**
 * The countries of the filter. They are of the campaign, not of the open
 * save, so stepping to another save keeps the chart's countries.
 */
export const chartCountriesQuery = (campaignId: string, filter: CountryMatcher) =>
  queryOptions({
    queryKey: ["eu4-chart-countries", campaignId, filter] as const,
    queryFn: () =>
      getEu4Worker()
        .eu4ChartCountries(filter, COUNTRY_LIMIT)
        .catch((error: unknown) => {
          throw Error(`The chart's countries could not be read: ${getErrorMessage(error)}`, {
            cause: error,
          });
        }),
    ...kept,
  });

/** The wars of a country, by the tag it holds in the open save, which keeps every war. */
export const countryWarsQuery = (save: string, tag: string) =>
  queryOptions({
    queryKey: ["eu4-country-wars", save, tag] as const,
    queryFn: () =>
      getEu4Worker()
        .eu4CountryWars(tag)
        .then(laneWars, (error: unknown): LaneWar[] => {
          // Without its wars, the lane stays empty.
          captureException(error, { tags: { msg: "campaign-wars" } });
          return [];
        }),
    ...kept,
  });

/** Where each province is, as the open save says. */
export const provincePlacesQuery = (save: string, ids: readonly number[]) =>
  queryOptions({
    queryKey: ["eu4-province-places", save, ids] as const,
    queryFn: () =>
      getEu4Worker()
        .eu4ProvincePlaces([...ids])
        .then(
          (found): ReadonlyMap<number, ProvincePlace> => new Map(found.map((x) => [x.id, x])),
          (error: unknown) => {
            // Without their places, the rows keep the provinces' IDs.
            captureException(error, { tags: { msg: "province-places" } });
            return new Map();
          },
        ),
    ...kept,
  });
