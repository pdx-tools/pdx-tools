import { useDeferredValue, useMemo } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { analysisQuery } from "@/features/campaign/analysis/analysisQuery";
import type { AnalysisSelection } from "@/features/campaign/analysis/selection";
import type { Batch, TypesOf } from "@/features/campaign/analysis/session";
import { useCampaignSelection } from "@/features/campaign/analysis/useCampaignSelection";
import { dayNumber } from "@/features/timeline/date";
import type { Eu5AnalysisStore, Eu5Query } from "@/wasm/wasm_eu5";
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

/** The saves that a series reads, their dates, and their descriptors */
export interface CampaignSaves {
  selection: AnalysisSelection;
  /** In days, by the id of each selected save */
  dates: Readonly<Record<string, number>>;
  /** Snapshot descriptor by id, for CSV metadata */
  snapshots: Readonly<Record<string, Eu5SnapshotDescriptor>>;
}

/**
 * The saves of the open campaign up to the date of the open one. Null when the
 * campaign history is off or has fewer than two of them: then no section asks
 * for a series. Rapid additions during an import are throttled via
 * `useCampaignSelection` and deferred so charts stay on screen while newer
 * saves are read.
 */
export function useCampaignSaves(): CampaignSaves | null {
  const readyIds = useMapHistory()?.readyIds;
  const campaignId = useEu5PlaythroughId();
  const saveDate = useEu5SaveDate();
  const snapshots = useHistory((history) => history.snapshots);
  const generation = eu5Analysis.generation();
  const wanted = useMemo((): AnalysisSelection | null => {
    const saves = readyIds && savesUntil(snapshots, readyIds, dayNumber(saveDate));
    if (!saves || !campaignId) return null;
    return {
      campaignId,
      generation,
      ids: saves.map(({ id }) => id),
    };
  }, [snapshots, readyIds, campaignId, saveDate, generation]);
  const throttled = useCampaignSelection(wanted);
  const selection = useDeferredValue(throttled);
  return useMemo((): CampaignSaves | null => {
    if (!selection) return null;
    const byId = new Map(snapshots.map((save) => [save.id, save]));
    const dates: Record<string, number> = {};
    const selected: Record<string, Eu5SnapshotDescriptor> = {};
    for (const id of selection.ids) {
      const save = byId.get(id);
      if (!save) return null;
      dates[id] = dayNumber(mapFrameDate(save));
      selected[id] = save;
    }
    return { selection, dates, snapshots: selected };
  }, [selection, snapshots]);
}

/**
 * Run named EU5 campaign analysis queries in one trip. Suspends until the
 * analysis worker answers, so callers render inside `CampaignBoundary`.
 */
export function useCampaignQuery<B extends Batch<TypesOf<Eu5AnalysisStore>>>(
  { selection }: CampaignSaves,
  queries: B,
) {
  return useSuspenseQuery(analysisQuery(eu5Analysis, selection, queries)).data;
}

export interface CampaignLine {
  /** A country id, or the id of a market's center */
  id: number;
  /** One for each date. Null in a save without the figure. */
  values: (number | null)[];
}

export interface CampaignSeries<Metric extends string> {
  /** The dates of the saves, in days */
  at: number[];
  /** Snapshot ids aligned with `at`, for CSV export */
  snapshotIds: string[];
  /** One line for each id that was asked for, in that order, also for one that no save has */
  lines: Record<Metric, CampaignLine[]>;
}

type SeriesQuery = Extract<Eu5Query, { kind: "countrySeries" | "marketSeries" }>;

/**
 * Metrics across saves, read in one trip. It suspends, so its section is a
 * child in a Suspense and an error boundary of its own.
 */
export function useCampaignSeries<Metric extends string>(
  saves: CampaignSaves,
  metrics: readonly Metric[],
  queryOf: (metric: Metric) => SeriesQuery,
): CampaignSeries<Metric> {
  const queries = Object.fromEntries(metrics.map((metric) => [metric, queryOf(metric)]));
  const data = useCampaignQuery(saves, queries);
  return useMemo(() => {
    const lines = Object.entries(data.result).map(([metric, series]): [string, CampaignLine[]] => [
      metric,
      series.map(({ key, values }) => ({ id: key, values: values.map((value) => value ?? null) })),
    ]);
    return {
      // The answer has no other saves than the selected ones.
      at: data.snapshotIds.map((id) => saves.dates[id]),
      snapshotIds: data.snapshotIds,
      lines: Object.fromEntries(lines) as Record<Metric, CampaignLine[]>,
    };
  }, [data, saves.dates]);
}
