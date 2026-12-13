import type { StoreApi } from "zustand";
import { localSaveRegistry } from "@/features/campaign/localSaves";
import type { CampaignSave, FileVersion } from "@/features/campaign/types";
import { compareDescriptors } from "./descriptor";
import type { SnapshotDescriptor, SourceAssociation } from "./descriptor";
import type { ImportProgressState } from "./importTiming";
import type { AnalysisWorkerOptions } from "./workerClient";

/** What analysis has of an upload. An upload does not change, so it needs no version. */
export type UploadAnalysis =
  | { kind: "ready"; snapshotId: string }
  /** A download can work on a retry. A save that could not be read fails again. */
  | { kind: "failed"; reason: "download" | "read"; error: string };

/** What this browser keeps of the campaign between visits. */
export type CampaignStoreStatus = {
  campaignId: string;
  /** The analysis generation that the kept points were restored into. */
  generation: number;
  state:
    | "ready"
    /** New points do not fit in the browser's quota. */
    | "full"
    /** The analysis bound stopped the restore: the earliest kept points wait on disk. */
    | "partial"
    /** This browser gives no private files to the site. */
    | "unavailable";
};

/** A snapshot's place in the campaign: where it came from. */
export type CampaignPoint = {
  /** The file name of the save, or "" for an upload. */
  name: string;
  /** The watch run that wrote it, or null for a dropped file or an upload. */
  watch: string | null;
  /** The upload of the point, by save ID. */
  upload?: string;
  /** Written to this browser's store, which keeps it until this tab removes it or Forget. */
  kept?: true;
};

/** The analysis of the claimed campaign. Campaign navigation owns files and the active save. */
export type CampaignAnalysisState<D extends SnapshotDescriptor = SnapshotDescriptor> = {
  snapshots: D[];
  /** The snapshot of each local save entry, by entry ID. */
  sources: Record<string, SourceAssociation>;
  analyzingEntryIds: readonly string[];
  failedSources: Record<string, { version: FileVersion | null; error: string }>;
  /** What analysis has of each upload, by save ID. */
  uploads: Record<string, UploadAnalysis>;
  analyzingUploadIds: readonly string[];
  /** Every snapshot's place in the campaign, by snapshot ID. */
  points: Record<string, CampaignPoint>;
  /** What this browser keeps of the claimed campaign, once restored. */
  stored: CampaignStoreStatus | null;
  analysisEnabledCampaigns: readonly string[];
  enableAnalysis: (campaignId: string) => void;
  /** The campaigns that do not start imports until the player resumes them. */
  pausedCampaigns: Record<string, PauseReason>;
  pauseAnalysis: (campaignId: string, reason?: PauseReason) => void;
  progress: ImportProgressState | null;
  issues: string[];
  cancel: (() => void) | null;
  add: (
    snapshots: D[],
    sources?: Record<string, SourceAssociation>,
    /** The snapshot of each upload, by save ID. */
    uploads?: Record<string, string>,
  ) => void;
  /** Remove the snapshots and the source associations to them. */
  removeSnapshots: () => void;
  /** Remove these snapshots and the source associations to them. */
  forget: (ids: readonly string[]) => void;
};

/** Why a campaign's reading stopped: the player stopped it, memory is full, or the worker failed. */
export type PauseReason = "stopped" | "full" | "failed";

export const withoutKey = <T>(record: Record<string, T>, key: string) => {
  const { [key]: _gone, ...rest } = record;
  return rest;
};

/** A zustand store that holds a campaign analysis. The store can hold more than the analysis. */
export type AnalysisHistory<D extends SnapshotDescriptor = SnapshotDescriptor> = StoreApi<
  CampaignAnalysisState<D>
>;

export function isAnalysisPaused(
  state: Pick<CampaignAnalysisState, "pausedCampaigns">,
  playthroughId: string | null | undefined,
) {
  return !!playthroughId && playthroughId in state.pausedCampaigns;
}

/** The initial analysis state and its actions, for a zustand store of a game. */
export function campaignAnalysisState<D extends SnapshotDescriptor>(
  set: StoreApi<CampaignAnalysisState<D>>["setState"],
): CampaignAnalysisState<D> {
  return {
    snapshots: [],
    sources: {},
    analyzingEntryIds: [],
    failedSources: {},
    uploads: {},
    analyzingUploadIds: [],
    points: {},
    stored: null,
    analysisEnabledCampaigns: [],
    enableAnalysis: (campaignId) =>
      set((state) => ({
        analysisEnabledCampaigns: [...new Set([...state.analysisEnabledCampaigns, campaignId])],
        pausedCampaigns: withoutKey(state.pausedCampaigns, campaignId),
      })),
    pausedCampaigns: {},
    pauseAnalysis: (campaignId, reason = "stopped") =>
      set((state) => ({
        pausedCampaigns: { ...state.pausedCampaigns, [campaignId]: reason },
      })),
    progress: null,
    issues: [],
    cancel: null,
    add: (snapshots, sources = {}, uploads = {}) =>
      set((state) => {
        const byId = new Map(state.snapshots.map((snapshot) => [snapshot.id, snapshot]));
        for (const snapshot of snapshots) byId.set(snapshot.id, snapshot);
        const failedSources = { ...state.failedSources };
        for (const id of Object.keys(sources)) delete failedSources[id];
        const ready = Object.entries(uploads).map(([id, snapshotId]) => [
          id,
          { kind: "ready", snapshotId } satisfies UploadAnalysis,
        ]);
        const points = { ...state.points };
        for (const { id } of snapshots) points[id] ??= { name: "", watch: null };
        const name = (id: string, name: string | undefined) => {
          if (points[id] && name && !points[id].name) points[id] = { ...points[id], name };
        };
        for (const [entryId, { snapshotId }] of Object.entries(sources))
          name(snapshotId, localSaveRegistry.get(entryId)?.name);
        for (const [saveId, snapshotId] of Object.entries(uploads))
          if (points[snapshotId] && !points[snapshotId].upload)
            points[snapshotId] = { ...points[snapshotId], upload: saveId };
        return {
          points,
          failedSources,
          snapshots: [...byId.values()].sort(compareDescriptors),
          sources: { ...state.sources, ...sources },
          uploads: { ...state.uploads, ...Object.fromEntries(ready) },
        };
      }),
    removeSnapshots: () =>
      set({ snapshots: [], sources: {}, uploads: {}, points: {}, stored: null }),
    forget: (ids) => set((state) => withoutSnapshots(state, ids)),
  };
}

/** The state without these snapshots and the source associations to them. */
/**
 * The snapshots of the open files and of the uploads among the campaign's
 * saves. Any other point of the campaign has figures only, also a kept
 * upload that the campaign no longer lists.
 */
export function heldSnapshots(
  state: Pick<CampaignAnalysisState, "sources" | "uploads">,
  saves: readonly CampaignSave[],
): Set<string> {
  const listedUploads = new Set(
    saves.flatMap((x) => (x.source.kind === "upload" ? [x.source.saveId] : [])),
  );
  return new Set([
    ...Object.values(state.sources).map((x) => x.snapshotId),
    ...Object.entries(state.uploads).flatMap(([saveId, x]) =>
      x.kind === "ready" && listedUploads.has(saveId) ? [x.snapshotId] : [],
    ),
  ]);
}

export function withoutSnapshots<D extends SnapshotDescriptor>(
  state: Pick<CampaignAnalysisState<D>, "snapshots" | "sources" | "uploads" | "points">,
  ids: readonly string[],
) {
  const gone = new Set(ids);
  return {
    snapshots: state.snapshots.filter((snapshot) => !gone.has(snapshot.id)),
    sources: Object.fromEntries(
      Object.entries(state.sources).filter(([, x]) => !gone.has(x.snapshotId)),
    ),
    uploads: Object.fromEntries(
      Object.entries(state.uploads).filter(
        ([, x]) => x.kind !== "ready" || !gone.has(x.snapshotId),
      ),
    ),
    points: Object.fromEntries(Object.entries(state.points).filter(([id]) => !gone.has(id))),
  };
}

/** What a session does to the analysis state when its worker fails or another campaign takes it. */
export function analysisSessionHandlers<D extends SnapshotDescriptor>(
  history: AnalysisHistory<D>,
): Pick<AnalysisWorkerOptions, "onFailure" | "onRelease"> {
  return {
    // The campaign stays paused, so it does not import again until the player resumes it.
    onFailure: (error, campaignId) => {
      const state = history.getState();
      state.cancel?.();
      // Paused first, so the kept points are not read again before a resume.
      if (campaignId) state.pauseAnalysis(campaignId, "failed");
      state.removeSnapshots();
      history.setState({ issues: [error.message] });
    },
    // Another campaign or game took the session. Its imports stop by themselves.
    onRelease: () => history.getState().removeSnapshots(),
  };
}
