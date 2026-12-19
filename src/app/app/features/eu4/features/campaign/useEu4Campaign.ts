import { useEffect, useMemo, useRef, useState } from "react";
import { useCampaignNavigation } from "@/features/campaign/CampaignProvider";
import { isAnalysisPaused } from "@/features/campaign/analysis/analysisState";
import { localSaveRegistry } from "@/features/campaign/localSaves";
import { useEu4FileVersion, useEu4Meta } from "@/features/eu4/store";
import { sameFileVersion } from "@/features/campaign/types";
import { readEu4Uploads } from "@/features/eu4/analysis/analyzeSaves";
import { analysisSaves, campaignPoints } from "@/features/eu4/analysis/campaignSaves";
import type { AnalysisSave, ChartedSave } from "@/features/eu4/analysis/campaignSaves";
import { useEu4History } from "@/features/eu4/analysis/store";
import { eu4Analysis } from "@/features/eu4/analysis/analysisClient";
import { nextSelection } from "@/features/campaign/analysis/selection";
import type { AnalysisSelection } from "@/features/campaign/analysis/selection";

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
  /** Download and read these saves that are uploads. */
  const read = (wanted: (save: AnalysisSave) => boolean) => {
    if (!playthroughId) return;
    useEu4History.getState().enableAnalysis(playthroughId);
    readUploads(
      saves.filter(wanted).map((x) => x.save),
      playthroughId,
    );
  };
  // The viewer has just downloaded the open upload, so it is read without a press, as local saves are.
  const openUpload = saves.find(
    (x) => x.save.isOpen && x.save.source.kind === "upload" && x.status === "pending",
  )?.save;
  const latestUpload = useRef(openUpload);
  useEffect(() => {
    latestUpload.current = openUpload;
  }, [openUpload]);
  const openUploadId =
    enabled && !paused && openUpload?.source.kind === "upload" ? openUpload.source.saveId : null;
  useEffect(() => {
    if (openUploadId && playthroughId && latestUpload.current)
      readUploads([latestUpload.current], playthroughId);
  }, [openUploadId, playthroughId]);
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
    (x) => !x.save.isOpen && x.save.source.kind === "upload" && x.status === "pending",
  ).length;
  return {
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
    stop: () => cancel?.(),
    /** Read the local saves and the open upload again after a stop; other uploads wait for their press. */
    resume: () => playthroughId && useEu4History.getState().enableAnalysis(playthroughId),
    readUploads: () => read((x) => x.status === "pending"),
    /** Download again only the uploads that failed to. */
    retryUploads: () => read((x) => x.status === "failed" && x.retry),
  };
}

function readUploads(saves: readonly ChartedSave[], playthroughId: string) {
  void readEu4Uploads(saves, playthroughId).catch((error) =>
    useEu4History.setState({ issues: [String(error)] }),
  );
}

export type Eu4Campaign = ReturnType<typeof useEu4Campaign>;

/**
 * The snapshots that the figures read: those of the saves that the chart
 * shows, as one value with their campaign and session. A snapshot that the
 * campaign list left out, such as of a date it shows another save of, adds
 * no tag switches. While an import adds snapshots, the selection changes
 * at most once a second, then to the latest; another campaign, a clear or
 * none at all changes it at once.
 */
export function useCampaignSelection({ playthroughId, saves }: Eu4Campaign) {
  const generation = eu4Analysis.generation();
  const wanted = useMemo((): AnalysisSelection | null => {
    const ids = saves.flatMap((x) => (x.snapshot ? [x.snapshot.id] : []));
    return playthroughId && ids.length ? { campaignId: playthroughId, generation, ids } : null;
  }, [playthroughId, generation, saves]);
  const [shown, setShown] = useState(wanted);
  // Another campaign, session or none shows in this render; more snapshots wait.
  const next = nextSelection(shown, wanted);
  if ("show" in next && next.show !== shown) setShown(next.show);
  const shownAt = useRef(0);
  useEffect(() => {
    shownAt.current = Date.now();
  }, [shown]);
  useEffect(() => {
    const due = nextSelection(shown, wanted, Date.now() - shownAt.current);
    if (!("wait" in due)) return;
    const timer = setTimeout(() => setShown(wanted), due.wait);
    return () => clearTimeout(timer);
  }, [shown, wanted]);
  return shown;
}
