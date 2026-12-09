import { localSaveRegistry } from "@/features/campaign/localSaves";
import type { LocalSaveEntry } from "@/features/campaign/localSaves";
import type { CampaignAnalysisState } from "@/features/campaign/analysis/analysisState";
import type { CampaignUpload } from "@/features/campaign/analysis/analyzeCampaign";
import { isEntryAnalyzed } from "@/features/campaign/analysis/autoAnalysis";
import {
  localSaveAnalysisStatus,
  localSaveSnapshotId,
} from "@/features/campaign/analysis/saveStatus";
import type { SaveAnalysisStatus } from "@/features/campaign/saveAnalysisPresentation";
import { saveProblemText } from "@/features/campaign/saveText";
import { isFiguresOnly } from "@/features/campaign/types";
import type { CampaignSave, ChartedSave, FiguresOnlySave } from "@/features/campaign/types";
import { dateSort, descriptorDate } from "@/features/campaign/analysis/descriptor";
import type { DateComponents } from "@/features/timeline/date";
import type { Eu4SnapshotDescriptor } from "./analysisTypes";

/** A campaign save that analysis reads, and its snapshot when analysis has it. */
export type AnalysisSave = {
  save: ChartedSave;
  /** The date that the parse read, or the date of the campaign list before a parse. */
  date: DateComponents;
  status: SaveAnalysisStatus;
  snapshot: Eu4SnapshotDescriptor | null;
  /** Why the save has no snapshot, when it failed. */
  error: string | null;
  /** True when a retry can work, such as after a failed download. */
  retry: boolean;
};

type AnalysisState = Pick<
  CampaignAnalysisState<Eu4SnapshotDescriptor>,
  "sources" | "snapshots" | "failedSources" | "analyzingEntryIds" | "uploads" | "analyzingUploadIds"
>;

/**
 * The saves that analysis reads: the campaign list keeps one save per date,
 * and a save known to be of another campaign is left out. Where a date has
 * a local file and an upload, the list keeps the file, so nothing downloads.
 * A save with figures only has its snapshot already.
 */
export function analysisCandidates(saves: readonly ChartedSave[]): ChartedSave[] {
  return saves.filter((save) => isFiguresOnly(save) || save.membership !== "different");
}

type PointState = Pick<CampaignAnalysisState, "snapshots" | "points" | "sources" | "uploads">;

/**
 * The saves that open, and the points of the campaign that no file or
 * listed upload holds now, as saves with figures only.
 */
export function campaignPoints(
  saves: readonly CampaignSave[],
  state: PointState,
  playthroughId: string | null,
): ChartedSave[] {
  const listed = new Set(
    saves.flatMap((x) => (x.source.kind === "upload" ? [x.source.saveId] : [])),
  );
  const held = new Set([
    ...Object.values(state.sources).map((x) => x.snapshotId),
    ...Object.entries(state.uploads).flatMap(([saveId, x]) =>
      x.kind === "ready" && listed.has(saveId) ? [x.snapshotId] : [],
    ),
  ]);
  const figures = state.snapshots.flatMap((snapshot): FiguresOnlySave[] => {
    const point = state.points[snapshot.id];
    if (!point || held.has(snapshot.id) || snapshot.campaignId !== playthroughId) return [];
    return [
      {
        key: `figures:${snapshot.id}`,
        date: descriptorDate(snapshot),
        name: point.name || "Upload",
        isOpen: false,
        source: {
          kind: "figures",
          snapshotId: snapshot.id,
          reason: point.watch !== null ? "writtenOver" : "notOpen",
        },
      },
    ];
  });
  return [...saves, ...figures];
}

/** The registry entries of the candidates that analysis has not read in their current version. */
export function pendingEntries(
  saves: readonly ChartedSave[],
  state: Pick<CampaignAnalysisState, "sources" | "snapshots">,
): LocalSaveEntry[] {
  const stored = new Set(state.snapshots.map((snapshot) => snapshot.id));
  return analysisCandidates(saves).flatMap((save) => {
    const entry = save.source.kind === "local" && save.source.entryId;
    const current = entry ? localSaveRegistry.get(entry) : undefined;
    return current && !isEntryAnalyzed(current, state.sources, stored) ? [current] : [];
  });
}

/** The uploads of the candidates without a snapshot, except those that could not be read. */
export function pendingUploads(
  saves: readonly ChartedSave[],
  state: Pick<CampaignAnalysisState, "uploads" | "snapshots">,
): CampaignUpload[] {
  const stored = new Set(state.snapshots.map((snapshot) => snapshot.id));
  return analysisCandidates(saves).flatMap((save) => {
    if (save.source.kind !== "upload") return [];
    const upload = state.uploads[save.source.saveId];
    const done =
      (upload?.kind === "ready" && stored.has(upload.snapshotId)) ||
      (upload?.kind === "failed" && upload.reason === "read");
    return done ? [] : [{ saveId: save.source.saveId, name: save.name }];
  });
}

/**
 * Each candidate with its analysis status and the snapshot of its current
 * version. The entries are those of the registry now.
 */
export function analysisSaves(
  saves: readonly ChartedSave[],
  state: AnalysisState,
  entries: readonly LocalSaveEntry[],
): AnalysisSave[] {
  const entryById = new Map(entries.map((entry) => [entry.id, entry]));
  const byId = new Map(state.snapshots.map((snapshot) => [snapshot.id, snapshot]));
  const ready = new Set(byId.keys());
  return (
    analysisCandidates(saves)
      .map((save): AnalysisSave => {
        if (isFiguresOnly(save)) {
          const snapshot = byId.get(save.source.snapshotId) ?? null;
          return {
            save,
            date: snapshot ? descriptorDate(snapshot) : save.date,
            status: snapshot ? "ready" : "failed",
            snapshot,
            error: null,
            retry: false,
          };
        }
        if (save.source.kind === "upload") {
          const { saveId } = save.source;
          const upload = state.uploads[saveId];
          const snapshot = upload?.kind === "ready" ? (byId.get(upload.snapshotId) ?? null) : null;
          const failed = upload?.kind === "failed" ? upload : null;
          return {
            save,
            date: snapshot ? descriptorDate(snapshot) : save.date,
            status: snapshot
              ? "ready"
              : state.analyzingUploadIds.includes(saveId)
                ? "analyzing"
                : failed
                  ? "failed"
                  : "pending",
            snapshot,
            error: failed && !snapshot ? failed.error : null,
            retry: failed?.reason === "download",
          };
        }
        const status = localSaveAnalysisStatus(save, state, ready) ?? "pending";
        const id = localSaveSnapshotId(save, state.sources);
        const entryId = save.source.entryId;
        const failure = entryId ? state.failedSources[entryId] : undefined;
        const problem = entryId ? entryById.get(entryId)?.problem : null;
        const snapshot = status === "ready" && id ? (byId.get(id) ?? null) : null;
        return {
          save,
          date: snapshot ? descriptorDate(snapshot) : save.date,
          status,
          snapshot,
          error:
            status !== "failed"
              ? null
              : problem && problem.kind !== "moved"
                ? saveProblemText(problem)
                : (failure?.error ?? null),
          retry: false,
        };
      })
      // Dots sit at the parsed date, so stepping through the saves follows them.
      .sort((a, b) => dateSort(a.date) - dateSort(b.date))
  );
}
