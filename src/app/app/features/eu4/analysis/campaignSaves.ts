import { localSaveRegistry } from "@/features/campaign/localSaves";
import type { LocalSaveEntry } from "@/features/campaign/localSaves";
import { heldSnapshots } from "@/features/campaign/analysis/analysisState";
import type { CampaignAnalysisState } from "@/features/campaign/analysis/analysisState";
import type { CampaignUpload } from "@/features/campaign/analysis/analyzeCampaign";
import { isEntryAnalyzed } from "@/features/campaign/analysis/autoAnalysis";
import {
  localSaveAnalysisStatus,
  localSaveSnapshotId,
} from "@/features/campaign/analysis/saveStatus";
import type { SaveAnalysisStatus } from "@/features/campaign/saveAnalysisPresentation";
import type { CampaignSave } from "@/features/campaign/types";
import { descriptorDate } from "@/features/campaign/analysis/descriptor";
import { dayNumber } from "@/features/timeline/date";
import type { DateComponents } from "@/features/timeline/date";
import type { Eu4SnapshotDescriptor } from "./analysisTypes";

/** Why the browser has the figures of a save but no file to open. */
export type FiguresOnlyReason =
  /** A watched state, which the game wrote over. */
  | "writtenOver"
  /** A save whose file this tab does not have. */
  | "notOpen";

/**
 * A save whose figures the campaign analysis kept, but whose file this tab
 * cannot open, such as a watched state that the game wrote over. It is
 * never a `CampaignSave`, so navigation cannot open it.
 */
export type FiguresOnlySave = Readonly<{
  key: string;
  date: DateComponents;
  name: string;
  isOpen: false;
  source: Readonly<{ kind: "figures"; snapshotId: string; reason: FiguresOnlyReason }>;
}>;

/** A save of the campaign chart: one that opens, or one with figures only. */
export type ChartedSave = CampaignSave | FiguresOnlySave;

export function isFiguresOnly(save: ChartedSave): save is FiguresOnlySave {
  return save.source.kind === "figures";
}

/** A campaign save that analysis reads, and its snapshot when analysis has it. */
export type AnalysisSave = {
  save: ChartedSave;
  /** The date that the parse read, or the date of the campaign list before a parse. */
  date: DateComponents;
  /** Of its current version, also while a watched file has the snapshot of an earlier write. */
  status: SaveAnalysisStatus;
  snapshot: Eu4SnapshotDescriptor | null;
  /** True after a failed download, which can work on a retry, until that ends too. */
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
  const held = heldSnapshots(state, saves);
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

/**
 * Each candidate with its analysis status and the snapshot of its current
 * version. The version is the registry's now, and each change of the registry
 * gives a new campaign list. The `watched` entry keeps its last write that was
 * read until the next one is, and for good when that one fails.
 */
export function analysisSaves(
  saves: readonly ChartedSave[],
  state: AnalysisState,
  watched?: string,
): AnalysisSave[] {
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
            retry: failed?.reason === "download" || upload?.kind === "again",
          };
        }
        const status = localSaveAnalysisStatus(save, state, ready) ?? "pending";
        const { entryId } = save.source;
        const id =
          entryId !== null && entryId === watched
            ? state.sources[entryId]?.snapshotId
            : localSaveSnapshotId(save, state.sources);
        const snapshot = byId.get(id ?? "") ?? null;
        return {
          save,
          date: snapshot ? descriptorDate(snapshot) : save.date,
          status: snapshot && status === "failed" ? "ready" : status,
          snapshot,
          retry: false,
        };
      })
      // Dots sit at the parsed date, so stepping through the saves follows them.
      .sort(byDate)
  );
}

const byDate = (a: AnalysisSave, b: AnalysisSave) => dayNumber(a.date) - dayNumber(b.date);

/**
 * The saves with the watched one as of its last write that is drawn, while
 * the figures of the next are read but not drawn. The last write is a save
 * with figures only by then, which the watched one stands for.
 */
export function withLastWrite(
  saves: readonly AnalysisSave[],
  watched: AnalysisSave,
  last: Eu4SnapshotDescriptor,
): AnalysisSave[] {
  return saves
    .filter((x) => x.snapshot?.id !== last.id)
    .map((x) => (x === watched ? { ...x, snapshot: last, date: descriptorDate(last) } : x))
    .sort(byDate);
}

/** How many uploads are read without a press, and the most that each press adds. */
export const UPLOAD_BUDGET = 24;
/** The uploads that download at a time. */
const UPLOAD_BATCH = 4;

/**
 * The campaign's uploads in the order that they are read: the first, the
 * last, then always the one farthest in time from those before it, so that
 * the first few already span the campaign. What is read changes nothing.
 */
export function uploadOrder(saves: readonly AnalysisSave[]): AnalysisSave[] {
  const left = saves
    .filter((x) => x.save.source.kind === "upload")
    .map((x) => ({ x, day: dayNumber(x.save.date), gap: Infinity }));
  const order: AnalysisSave[] = [];
  while (left.length) {
    // The saves are in date order, so the earlier of two equally far ones is next.
    const next = left.reduce((a, b) => (b.gap > a.gap ? b : a));
    left.splice(left.indexOf(next), 1);
    for (const other of left) other.gap = Math.min(other.gap, Math.abs(other.day - next.day));
    order.push(next.x);
  }
  return order;
}

/** True while a save has neither figures nor a failure. */
export const isUnread = ({ status }: AnalysisSave) =>
  status === "pending" || status === "analyzing";

/**
 * The unread uploads that are read without a press, in the order that they are
 * read: the open one, those that are read now or that the player asked for
 * again, then as many as the budget leaves after these and those already read
 * or failed. So a save that joins the list starts no other downloads.
 */
export function dueUploads(saves: readonly AnalysisSave[], budget: number): AnalysisSave[] {
  const order = uploadOrder(saves);
  const unread = order.filter(isUnread);
  const first = [
    ...unread.filter((x) => x.save.isOpen),
    ...unread.filter((x) => (x.status === "analyzing" || x.retry) && !x.save.isOpen),
  ];
  const left = budget - (order.length - unread.length) - first.length;
  const others = unread.filter((x) => !first.includes(x));
  return [...first, ...others.slice(0, Math.max(0, left))];
}

/** The uploads to download next: the open one alone, then a few at a time. */
export function nextUploads(saves: readonly AnalysisSave[], budget: number): CampaignUpload[] {
  const due = dueUploads(saves, budget);
  return due
    .slice(0, due[0]?.save.isOpen ? 1 : UPLOAD_BATCH)
    .flatMap(({ save: { source, name } }) =>
      source.kind === "upload" ? [{ saveId: source.saveId, name }] : [],
    );
}
