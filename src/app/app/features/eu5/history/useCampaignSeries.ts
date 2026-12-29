import { useDeferredValue, useMemo } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { analysisQuery } from "@/features/campaign/analysis/analysisQuery";
import type { AnalysisSelection } from "@/features/campaign/analysis/selection";
import { dayNumber } from "@/features/timeline/date";
import type { Eu5Query } from "@/wasm/wasm_eu5";
import { useEu5PlaythroughId, useEu5SaveDate } from "../store";
import { eu5Analysis } from "./analysisClient";
import type { Eu5SnapshotDescriptor } from "./analysisTypes";
import { useMapHistory } from "./context";
import { mapFrameDate } from "./mapPlayback";
import { useHistory } from "./store";

/** The saves of the campaign up to `date`, in date order, or null when they make no line. */
function savesUntil(
  snapshots: readonly Eu5SnapshotDescriptor[],
  readyIds: ReadonlySet<string>,
  date: number,
): Eu5SnapshotDescriptor[] | null {
  const saves = snapshots
    .filter((save) => readyIds.has(save.id) && dayNumber(mapFrameDate(save)) <= date)
    .sort((a, b) => a.dateSort - b.dateSort);
  return saves.length < 2 ? null : saves;
}

/** The saves that a series reads, and their dates */
export interface CampaignSaves {
  selection: AnalysisSelection;
  /** In days, by the id of each selected save */
  dates: Readonly<Record<string, number>>;
}

/**
 * The saves of the open campaign up to the date of the open one. Null when the
 * campaign history is off or has fewer than two of them: then no section asks
 * for a series. They are deferred, so that a chart stays while the series with
 * one more save are read.
 */
export function useCampaignSaves(): CampaignSaves | null {
  const readyIds = useMapHistory()?.readyIds;
  const campaignId = useEu5PlaythroughId();
  const saveDate = useEu5SaveDate();
  const snapshots = useHistory((history) => history.snapshots);
  const campaign = useMemo((): CampaignSaves | null => {
    const saves = readyIds && savesUntil(snapshots, readyIds, dayNumber(saveDate));
    if (!saves || !campaignId) return null;
    return {
      selection: {
        campaignId,
        generation: eu5Analysis.generation(),
        ids: saves.map(({ id }) => id),
      },
      dates: Object.fromEntries(saves.map((save) => [save.id, dayNumber(mapFrameDate(save))])),
    };
  }, [snapshots, readyIds, campaignId, saveDate]);
  return useDeferredValue(campaign);
}

interface CampaignLine {
  /** A country id, or the id of a market's center */
  id: number;
  /** One for each date. Null in a save without the figure. */
  values: (number | null)[];
}

interface CampaignSeries<Metric extends string> {
  /** The dates of the saves, in days */
  at: number[];
  /** One line for each id that was asked for, in that order, also for one that no save has */
  lines: Record<Metric, CampaignLine[]>;
}

type SeriesQuery = Extract<Eu5Query, { kind: "countrySeries" | "marketSeries" }>;

/**
 * Metrics across saves, read in one trip. It suspends, so its section is a
 * child in a Suspense and an error boundary of its own.
 */
export function useCampaignSeries<Metric extends string>(
  { selection, dates }: CampaignSaves,
  metrics: readonly Metric[],
  queryOf: (metric: Metric) => SeriesQuery,
): CampaignSeries<Metric> {
  const queries = Object.fromEntries(metrics.map((metric) => [metric, queryOf(metric)]));
  const { data } = useSuspenseQuery(analysisQuery(eu5Analysis, selection, queries));
  return useMemo(() => {
    const lines = Object.entries(data.result).map(([metric, series]): [string, CampaignLine[]] => [
      metric,
      series.map(({ key, values }) => ({ id: key, values: values.map((value) => value ?? null) })),
    ]);
    return {
      // The answer has no other saves than the selected ones.
      at: data.snapshotIds.map((id) => dates[id]),
      lines: Object.fromEntries(lines) as Record<Metric, CampaignLine[]>,
    };
  }, [data, dates]);
}
