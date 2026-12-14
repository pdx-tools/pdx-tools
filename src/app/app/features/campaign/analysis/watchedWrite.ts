import type { LocalSaveEntry } from "@/features/campaign/localSaves";
import { IMPORT_BUSY_ERROR, analysisAdmission } from "./admission";
import type { CampaignAnalysisState } from "./analysisState";
import type { CampaignAnalyzer } from "./analyzeCampaign";
import type { SnapshotDescriptor } from "./descriptor";
import { importBatch } from "./importScheduler";
import type { AnalysisSink, AppendResult } from "./importScheduler";
import { MEMORY_LIMIT_ERROR } from "./session";
import { associateSources } from "./sources";

/**
 * Make the file's point, read before the watch began, the first point of the
 * watch run. Null when the point has a run already.
 */
export function adoptWatchStart(
  state: Pick<CampaignAnalysisState, "points" | "sources">,
  entryId: string,
  watch: string,
): Pick<CampaignAnalysisState, "points"> | null {
  const id = state.sources[entryId]?.snapshotId;
  const point = id ? state.points[id] : undefined;
  if (!id || !point || point.watch !== null) return null;
  return { points: { ...state.points, [id]: { ...point, watch } } };
}

export type WriteOutcome =
  /** The campaign has the figures of the write. */
  | { kind: "kept" }
  /** Another save holds the write's date, and its figures stand for it. */
  | { kind: "skipped" }
  /** A complete parse of another playthrough. Only this stops the watch. */
  | { kind: "otherCampaign" }
  /** A read or parse failed, such as while the game writes the file. */
  | { kind: "failed"; error: string }
  /** Another analysis runs. Try again later. */
  | { kind: "busy" }
  /** The campaign analysis is full. */
  | { kind: "full"; error: string };

/** True when a save other than this entry holds the snapshot. */
function heldElsewhere(
  state: Pick<CampaignAnalysisState, "sources" | "uploads">,
  entryId: string,
  id: string,
) {
  return (
    Object.entries(state.sources).some(
      ([x, source]) => x !== entryId && source.snapshotId === id,
    ) || Object.values(state.uploads).some((x) => x.kind === "ready" && x.snapshotId === id)
  );
}

/**
 * Add the figures of a new write of a watched file to the campaign analysis.
 * The store keeps one point for each date, so a write replaces the point of
 * its date. A write dated before watched points means that the player loaded
 * an older save: it supersedes them. A point that another save holds stays,
 * and a write of its date keeps no figures of its own.
 */
export function watchedWriteImporter<
  Api,
  R extends { descriptor: SnapshotDescriptor },
  D extends SnapshotDescriptor,
>({
  history,
  analysis,
  parser,
}: Pick<CampaignAnalyzer<Api, R, D>, "history" | "analysis" | "parser">) {
  return async function importWrite(
    entry: LocalSaveEntry,
    file: File,
    playthroughId: string,
    /** The watch run of the write. */
    watch: string,
    /**
     * The file as it was when the watch began. The player opened it, so it
     * supersedes nothing.
     */
    start: boolean,
    /** The snapshot of this write, when the viewer's parse gave it. */
    parsed: R | null = null,
  ): Promise<WriteOutcome> {
    let lease;
    try {
      lease = analysisAdmission().acquireImport();
    } catch (error) {
      if (error instanceof Error && error.name === IMPORT_BUSY_ERROR) return { kind: "busy" };
      throw error;
    }
    const remove = async (ids: string[]) => {
      if (!ids.length) return;
      await analysis.remove(ids);
      history.getState().forget(ids);
    };
    // The write's date is another save's, so the write is not its point.
    let skipped = false;
    const sink: AnalysisSink<R, D> = {
      generation: analysis.generation,
      signal: analysis.signal,
      append: async (generation, output, lease): Promise<AppendResult<D>> => {
        const { id, dateSort, campaignId } = output.descriptor;
        const state = history.getState();
        const others = state.snapshots.filter((x) => x.campaignId === campaignId && x.id !== id);
        const sameDate = others.find((x) => x.dateSort === dateSort);
        if (sameDate && heldElsewhere(state, entry.id, sameDate.id)) {
          skipped = true;
          return { descriptor: sameDate, duplicate: true };
        }
        // The store swaps them in one step, so a failure keeps the snapshot of the date.
        const stored = await analysis.append(generation, output, lease, sameDate?.id);
        if (sameDate) history.getState().forget([sameDate.id]);
        if (!start) {
          const later = others.filter(
            (x) =>
              x.dateSort > dateSort &&
              state.points[x.id]?.watch != null &&
              !heldElsewhere(state, entry.id, x.id),
          );
          await remove(later.map((x) => x.id));
        }
        return stored;
      },
    };
    const keep = ({ descriptor, duplicate }: AppendResult<D>): WriteOutcome => {
      if (skipped) return { kind: "skipped" };
      history.getState().add([descriptor], associateSources([{ entry, file }], file, descriptor));
      const state = history.getState();
      const point = state.points[descriptor.id];
      // A new point is of this run; the opened file is a point already, such as a dropped copy.
      if (point && point.watch === null && (!duplicate || start))
        history.setState({ points: { ...state.points, [descriptor.id]: { ...point, watch } } });
      return { kind: "kept" };
    };
    try {
      analysis.claim(playthroughId);
      if (parsed) {
        try {
          return keep(await sink.append(analysis.generation(), parsed, lease));
        } catch (error) {
          if (error instanceof Error && error.name === MEMORY_LIMIT_ERROR)
            return { kind: "full", error: error.message };
          throw error;
        }
      }
      let outcome = null as WriteOutcome | null;
      const result = await importBatch([file], parser, sink, {
        signal: analysis.signal(),
        lease,
        concurrency: 1,
        refuseOutput: ({ descriptor }) => {
          if (descriptor.campaignId === playthroughId) return null;
          outcome = { kind: "otherCampaign" };
          return "belongs to another campaign";
        },
        onFileComplete: (completion) => {
          if ("descriptor" in completion) {
            const { descriptor, status } = completion;
            outcome = keep({ descriptor, duplicate: status === "duplicate" });
          }
        },
      });
      if (outcome) return outcome;
      if (result.memoryFull) return { kind: "full", error: result.memoryFull };
      return { kind: "failed", error: result.failures[0]?.error ?? "The save could not be read." };
    } finally {
      lease.release();
    }
  };
}
