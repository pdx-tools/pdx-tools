import { useMemo } from "react";
import { useCampaignNavigation } from "@/features/campaign/CampaignProvider";
import { isAnalysisPaused } from "@/features/campaign/analysis/analysisState";
import { localSaveRegistry } from "@/features/campaign/localSaves";
import { useEu4FileVersion, useEu4Meta } from "@/features/eu4/store";
import { sameFileVersion } from "@/features/campaign/types";
import { readEu4Uploads } from "@/features/eu4/analysis/analyzeSaves";
import { analysisSaves, campaignPoints } from "@/features/eu4/analysis/campaignSaves";
import { eu4Analysis } from "@/features/eu4/analysis/analysisClient";
import { useEu4History } from "@/features/eu4/analysis/store";
import type { AnalysisSave } from "@/features/eu4/analysis/campaignSaves";
import { useAnalysisQuery } from "@/features/campaign/analysis/useAnalysisQuery";
import type { Batch, TypesOf } from "@/features/campaign/analysis/session";
import type { Eu4AnalysisStore } from "@/wasm/wasm_eu4";

/** The open campaign, the saves that analysis reads and what analysis has of them. */
export function useEu4Campaign() {
  const nav = useCampaignNavigation();
  const playthroughId = useEu4Meta().playthroughId;
  const entries = localSaveRegistry.useEntries();
  const snapshots = useEu4History((state) => state.snapshots);
  const sources = useEu4History((state) => state.sources);
  const failedSources = useEu4History((state) => state.failedSources);
  const analyzingEntryIds = useEu4History((state) => state.analyzingEntryIds);
  const uploads = useEu4History((state) => state.uploads);
  const analyzingUploadIds = useEu4History((state) => state.analyzingUploadIds);
  const progress = useEu4History((state) => state.progress);
  const issues = useEu4History((state) => state.issues);
  const cancel = useEu4History((state) => state.cancel);
  const pause = useEu4History((state) =>
    playthroughId && isAnalysisPaused(state, playthroughId)
      ? state.pausedCampaigns[playthroughId]
      : null,
  );
  const paused = pause !== null;
  const enabled = useEu4History(
    (state) => !!playthroughId && state.analysisEnabledCampaigns.includes(playthroughId),
  );
  const campaignPointMap = useEu4History((state) => state.points);
  const points = useMemo(
    () =>
      campaignPoints(
        nav?.saves ?? [],
        { snapshots, points: campaignPointMap, sources, uploads },
        playthroughId,
      ),
    [nav?.saves, snapshots, campaignPointMap, sources, uploads, playthroughId],
  );
  const saves = useMemo(
    () =>
      analysisSaves(
        points,
        {
          snapshots: snapshots.filter((snapshot) => snapshot.campaignId === playthroughId),
          sources,
          failedSources,
          analyzingEntryIds,
          uploads,
          analyzingUploadIds,
        },
        entries,
      ),
    [
      points,
      snapshots,
      sources,
      failedSources,
      analyzingEntryIds,
      uploads,
      analyzingUploadIds,
      playthroughId,
      entries,
    ],
  );
  // The marker needs the snapshot of the bytes that the viewer parsed.
  const fileVersion = useEu4FileVersion();
  const openSave = saves.find((x) => x.save.isOpen && x.snapshot) ?? null;
  const source =
    openSave?.save.source.kind === "local" && openSave.save.source.entryId
      ? sources[openSave.save.source.entryId]
      : null;
  const sameBytes =
    openSave?.save.source.kind === "upload" ||
    (!!source && !!fileVersion && sameFileVersion(source.version, fileVersion));
  const open = openSave && sameBytes ? openSave : null;
  const waitingUploads = saves.filter(
    (x) => x.save.source.kind === "upload" && x.status === "pending",
  ).length;
  // The session of the snapshots, which a clear or another campaign ends. The memo keeps it
  // with them, so the sheet's deferred renders ask the session that their snapshots are of.
  const session = eu4Analysis.signal();
  // One value while nothing changes, so the sheet can defer it.
  return useMemo(
    () => ({
      nav,
      playthroughId,
      saves,
      /** The open save, when its snapshot is of the bytes that the viewer parsed. */
      open,
      enabled,
      paused,
      /** Why the campaign's reading stopped, while it is paused. */
      pause,
      progress,
      issues,
      waitingUploads,
      session,
      stop: () => cancel?.(),
      /** Read the local saves again after a stop; uploads still wait for their press. */
      resume: () => playthroughId && useEu4History.getState().enableAnalysis(playthroughId),
      /** Download and read the uploads; local saves are read without a press. */
      readUploads: () => {
        if (!playthroughId) return;
        useEu4History.getState().enableAnalysis(playthroughId);
        void readEu4Uploads(points, playthroughId).catch((error) =>
          useEu4History.setState({ issues: [String(error)] }),
        );
      },
    }),
    [
      nav,
      playthroughId,
      saves,
      open,
      enabled,
      paused,
      pause,
      progress,
      issues,
      waitingUploads,
      session,
      cancel,
      points,
    ],
  );
}

export type Eu4Campaign = ReturnType<typeof useEu4Campaign>;

/** Run named queries on the snapshots that the chart shows. This suspends until they answer. */
export function useCampaignQuery<B extends Batch<TypesOf<Eu4AnalysisStore>>>(
  campaign: Eu4Campaign,
  queries: B,
) {
  const { playthroughId: campaignId, session, saves } = campaign;
  return useAnalysisQuery(eu4Analysis, { campaignId, session, ids: shownIds(saves), queries });
}

/**
 * The snapshots of the saves that the chart shows. A snapshot that the
 * campaign list left out, such as of a date it shows another save of, adds
 * no tag switches.
 */
export function shownIds(saves: readonly AnalysisSave[]) {
  return saves.flatMap((x) => (x.snapshot ? [x.snapshot.id] : []));
}
