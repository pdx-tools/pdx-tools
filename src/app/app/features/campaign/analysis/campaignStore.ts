import type { CampaignAnalysisState, CampaignPoint } from "./analysisState";
import { compareDescriptors } from "./descriptor";
import type { SnapshotDescriptor } from "./descriptor";

/** The folder of a game's kept campaigns, in this browser's private files. */
export async function gameDir(game: string, create: boolean) {
  const root = await navigator.storage.getDirectory();
  const campaigns = await root.getDirectoryHandle("campaigns", { create });
  return campaigns.getDirectoryHandle(game, { create });
}

/**
 * The folder of what this browser keeps of one campaign: for each point,
 * `<id>.gz` with its snapshot and then `<id>.json` with its record. While
 * campaign analysis is behind the developer flag, all of it is disposable:
 * a restore deletes what it cannot read, such as a snapshot of another
 * version or an earlier layout.
 */
export async function campaignDir(game: string, campaignId: string, create: boolean) {
  const dir = await gameDir(game, create);
  return dir.getDirectoryHandle(encodeURIComponent(campaignId), { create });
}

/** A point as the store keeps it. */
export type KeptPoint = Omit<CampaignPoint, "kept"> & { id: string };

export type PersistRequest = {
  /** Points to keep. A kept point is never written again, so a Forget in another tab stays. */
  points: KeptPoint[];
  /** Kept points that this tab removed, whose files go. */
  removed: string[];
};

export type RestoreReply<D> = {
  /** The kept points that the analysis holds now, with their descriptors. */
  points: KeptPoint[];
  descriptors: D[];
  /** The analysis bound stopped the restore. */
  full: boolean;
};

export type PersistReply = {
  /** The points written; the first that does not fit stops the rest. */
  kept: string[];
  full: boolean;
};

/** The points of the campaign that this browser does not keep yet. */
export function unkeptPoints(
  state: Pick<CampaignAnalysisState, "snapshots" | "points">,
  campaignId: string,
): KeptPoint[] {
  return state.snapshots.flatMap((snapshot) => {
    const point = state.points[snapshot.id];
    if (!point || point.kept || snapshot.campaignId !== campaignId) return [];
    const { kept: _, ...record } = point;
    return [{ id: snapshot.id, ...record }];
  });
}

/**
 * Join the kept points of earlier visits to this visit's. A kept upload
 * stands for its save, so it is not downloaded again.
 */
export function withRestored<D extends SnapshotDescriptor>(
  state: Pick<CampaignAnalysisState<D>, "snapshots" | "points" | "uploads">,
  reply: Pick<RestoreReply<D>, "points" | "descriptors">,
): Pick<CampaignAnalysisState<D>, "snapshots" | "points" | "uploads"> {
  const byId = new Map(state.snapshots.map((x) => [x.id, x]));
  for (const descriptor of reply.descriptors)
    if (!byId.has(descriptor.id)) byId.set(descriptor.id, descriptor);
  const points = { ...state.points };
  const uploads = { ...state.uploads };
  for (const { id, ...point } of reply.points) {
    if (!byId.has(id)) continue;
    points[id] = { ...points[id], ...point, kept: true };
    if (point.upload) uploads[point.upload] ??= { kind: "ready", snapshotId: id };
  }
  return { snapshots: [...byId.values()].sort(compareDescriptors), points, uploads };
}
