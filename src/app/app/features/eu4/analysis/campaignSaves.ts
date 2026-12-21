import { isUnread as isUnreadEntry, localSaveRegistry } from "@/features/campaign/localSaves";
import type { LocalSaveEntry } from "@/features/campaign/localSaves";
import type { CampaignAnalysisState } from "@/features/campaign/analysis/analysisState";
import type { CampaignUpload } from "@/features/campaign/analysis/analyzeCampaign";
import { isEntryAnalyzed } from "@/features/campaign/analysis/autoAnalysis";
import { localSaveAnalysisStatus } from "@/features/campaign/analysis/saveStatus";
import type { SaveAnalysisStatus } from "@/features/campaign/saveAnalysisPresentation";
import type { CampaignSave } from "@/features/campaign/types";
import { descriptorDate } from "@/features/campaign/analysis/descriptor";
import { dayNumber } from "@/features/timeline/date";
import type { DateComponents } from "@/features/timeline/date";
import type { Eu4SnapshotDescriptor } from "./analysisTypes";

/** A campaign save that analysis reads, and its snapshot when analysis has it. */
export type AnalysisSave = {
  save: CampaignSave;
  /** The date that the parse read, or the date of the campaign list before a parse. */
  date: DateComponents;
  status: SaveAnalysisStatus;
  snapshot: Eu4SnapshotDescriptor | null;
  /** True after a failed download, which can work on a retry, until that ends too. */
  retry: boolean;
  /** The other saves of its date, which the chart has no room for. */
  sameDate: readonly CampaignSave[];
};

type AnalysisState = Pick<
  CampaignAnalysisState<Eu4SnapshotDescriptor>,
  "sources" | "snapshots" | "failedSources" | "analyzingEntryIds" | "uploads" | "analyzingUploadIds"
>;

/** The saves that analysis reads: all but those known to be of another campaign. */
export function analysisCandidates(saves: readonly CampaignSave[]): CampaignSave[] {
  return saves.filter((save) => save.membership !== "different");
}

/** The registry entries of the candidates that analysis has not read, once their copies are made. */
export function pendingEntries(
  saves: readonly CampaignSave[],
  state: Pick<CampaignAnalysisState, "sources" | "snapshots">,
): LocalSaveEntry[] {
  const stored = new Set(state.snapshots.map((snapshot) => snapshot.id));
  return analysisCandidates(saves).flatMap((save) => {
    const entry = save.source.kind === "local" && save.source.entryId;
    const current = entry ? localSaveRegistry.get(entry) : undefined;
    return current && !isUnreadEntry(current) && !isEntryAnalyzed(current, state.sources, stored)
      ? [current]
      : [];
  });
}

/**
 * One candidate for each date, with its analysis status and its snapshot: the
 * open save, else the last written one that was not refused.
 */
export function analysisSaves(
  saves: readonly CampaignSave[],
  state: AnalysisState,
): AnalysisSave[] {
  const byId = new Map(state.snapshots.map((snapshot) => [snapshot.id, snapshot]));
  const ready = new Set(byId.keys());
  const byDay = new Map<number, Omit<AnalysisSave, "sameDate">[]>();
  for (const save of analysisCandidates(saves)) {
    const read = withAnalysis(save, state, byId, ready);
    const day = dayNumber(read.date);
    byDay.set(day, [...(byDay.get(day) ?? []), read]);
  }
  return (
    [...byDay.values()]
      .map((ofDate): AnalysisSave => {
        const shown =
          ofDate.find((x) => x.save.isOpen) ??
          ofDate.findLast((x) => x.status !== "failed") ??
          ofDate.at(-1)!;
        return {
          ...shown,
          sameDate: ofDate.flatMap((x) => (x === shown ? [] : [x.save])),
        };
      })
      // Dots sit at the parsed date, so stepping through the saves follows them.
      .sort((a, b) => dayNumber(a.date) - dayNumber(b.date))
  );
}

function withAnalysis(
  save: CampaignSave,
  state: AnalysisState,
  byId: ReadonlyMap<string, Eu4SnapshotDescriptor>,
  ready: ReadonlySet<string>,
): Omit<AnalysisSave, "sameDate"> {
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
  const snapshot = byId.get(state.sources[save.source.entryId ?? ""]) ?? null;
  return {
    save,
    date: snapshot ? descriptorDate(snapshot) : save.date,
    status: localSaveAnalysisStatus(save, state, ready) ?? "pending",
    snapshot,
    retry: false,
  };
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
