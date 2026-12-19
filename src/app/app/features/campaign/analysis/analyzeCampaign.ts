import { analysisAdmission } from "@/features/campaign/analysis/admission";
import { importBatch } from "@/features/campaign/analysis/importScheduler";
import type { AnalysisSink, ParserAdapter } from "@/features/campaign/analysis/importScheduler";
import {
  associateSources,
  currentEntry,
  readSources,
  sourcesByFile,
} from "@/features/campaign/analysis/sources";
import type { LocalSaveEntry } from "@/features/campaign/localSaves";
import { fileVersion } from "@/features/campaign/types";
import { withoutKey } from "./analysisState";
import type { AnalysisHistory } from "./analysisState";
import type { SnapshotDescriptor } from "./descriptor";
import type { ImportPhaseState } from "./importTiming";

/** The parts of a game that analyze its campaign saves. */
export type CampaignAnalyzer<Api, R, D extends SnapshotDescriptor> = {
  history: AnalysisHistory<D>;
  analysis: AnalysisSink<R, D> & { claim: (campaignId: string) => void };
  parser: ParserAdapter<Api, R>;
  /**
   * Download an uploaded save from the endpoint that the viewer reads, as a
   * file that the parser accepts.
   */
  download?: (upload: CampaignUpload, signal: AbortSignal) => Promise<File>;
  /**
   * A new snapshot replaces the snapshot of its date that no save holds,
   * such as of an earlier version of a file. A game that shows every
   * snapshot keeps them.
   */
  replaceSameDate?: boolean;
};

/** The most saves that one import reads. */
export const IMPORT_LIMIT = 1000;

/** An uploaded save of the campaign. */
export type CampaignUpload = { saveId: string; name: string };

/**
 * Analyze local campaign entries, or uploads, without opening a save or
 * controlling navigation. The uploads of one call are all in memory at once.
 * Each upload keeps its own failure, so only local entries change the notices.
 */
export function campaignAnalyzer<
  Api,
  R extends { descriptor: SnapshotDescriptor },
  D extends SnapshotDescriptor,
>({ history, analysis, parser, download, replaceSameDate = false }: CampaignAnalyzer<Api, R, D>) {
  return async function analyzeCampaign(
    entries: LocalSaveEntry[],
    playthroughId: string,
    uploads: readonly CampaignUpload[] = [],
  ) {
    if (!playthroughId) throw Error("This save has no campaign identity.");
    if (!entries.length && !uploads.length)
      throw Error("Add local saves to analyze this campaign.");
    if (entries.length + uploads.length > IMPORT_LIMIT)
      throw Error(`Analyze at most ${IMPORT_LIMIT} saves at a time.`);
    if (uploads.length && !download) throw Error("This game cannot analyze uploads.");
    // One import runs in the tab, for all games.
    const lease = analysisAdmission().acquireImport();
    analysis.claim(playthroughId);
    // Another claim, such as of a save that opens while files are read, ends the import.
    const session = analysis.signal();
    const controller = new AbortController();
    const startedAt = performance.now();
    const issues: string[] = [];
    history.setState((state) => ({
      pausedCampaigns: withoutKey(state.pausedCampaigns, playthroughId),
      progress: { completed: 0, total: entries.length + uploads.length, startedAt },
      analyzingEntryIds: [],
      ...(!uploads.length && { issues: [] }),
      cancel: () => {
        history.getState().pauseAnalysis(playthroughId);
        controller.abort();
      },
    }));
    const signal = AbortSignal.any([controller.signal, session]);
    const recordFailure = (entry: LocalSaveEntry, error: string, file?: File) => {
      if (!currentEntry(entry, file)) return;
      const version = file ? fileVersion(file) : entry.version;
      history.setState((state) => ({
        failedSources: { ...state.failedSources, [entry.id]: { version, error } },
      }));
    };
    const recordUpload = (saveId: string, reason: "download" | "read", error: string) =>
      history.setState((state) => ({
        uploads: { ...state.uploads, [saveId]: { kind: "failed", reason, error } },
      }));

    // The store keeps one snapshot for each date. The files of this import
    // hold their earlier versions no longer, but what it added stays. An
    // upload holds nothing: the campaign list keeps a file over an upload of
    // its date, and one upload for each date.
    const reading = new Set(entries.map((x) => x.id));
    const added = new Set<string>();
    const sink: AnalysisSink<R, D> = {
      generation: analysis.generation,
      signal: analysis.signal,
      append: async (generation, output, lease) => {
        const { id, dateSort, campaignId } = output.descriptor;
        const state = history.getState();
        const held = new Set([
          ...added,
          ...Object.entries(state.sources).flatMap(([entryId, x]) =>
            reading.has(entryId) ? [] : [x.snapshotId],
          ),
        ]);
        const replaced = state.snapshots.find(
          (x) =>
            x.dateSort === dateSort &&
            x.campaignId === campaignId &&
            x.id !== id &&
            !held.has(x.id),
        );
        const replaces = replaceSameDate ? replaced?.id : undefined;
        // The store swaps them in one step, so a failure keeps the replaced snapshot.
        const stored = await analysis.append(generation, output, lease, replaces);
        if (replaces) history.getState().forget([replaces]);
        added.add(stored.descriptor.id);
        return stored;
      },
    };

    try {
      if (uploads.length && download) {
        history.setState({ analyzingUploadIds: uploads.map((x) => x.saveId) });
        const uploadOf = new Map<File, CampaignUpload>();
        await Promise.all(
          uploads.map(async (upload) => {
            try {
              uploadOf.set(await download(upload, signal), upload);
            } catch (error) {
              if (!signal.aborted) recordUpload(upload.saveId, "download", String(error));
            }
          }),
        );
        if (signal.aborted) return;
        const result = await importBatch([...uploadOf.keys()], parser, sink, {
          signal,
          lease,
          onFileComplete: (completion) => {
            const { saveId } = uploadOf.get(completion.file)!;
            if ("descriptor" in completion) {
              const { descriptor } = completion;
              history.getState().add([descriptor], {}, { [saveId]: descriptor.id });
            } else if (completion.status === "failed") {
              recordUpload(saveId, "read", completion.error);
            }
          },
          refuseOutput: ({ descriptor }) =>
            descriptor.campaignId === playthroughId
              ? null
              : "belongs to another campaign; not analyzed with this campaign.",
        });
        // Do not download more saves that cannot fit. The end of the session frees the memory.
        if (result.memoryFull && !signal.aborted)
          history.getState().pauseAnalysis(playthroughId, "memory");
      } else {
        const { sources, failures } = await readSources(entries, signal).catch((error) => {
          if (signal.aborted) return { sources: [], failures: [] };
          throw error;
        });
        if (signal.aborted) return;
        for (const { entry, error } of failures) {
          issues.push(`${entry.name}: ${error}`);
          recordFailure(entry, error);
        }
        const unavailable = entries.length - sources.length;
        const byFile = sourcesByFile(sources);
        const sourcesOf = (file: File) => byFile.get(file) ?? [];
        // These saves are not failures. Their identity moves them to another campaign.
        const otherCampaign = new Set<File>();
        let lastProgress = 0;
        let phase: ImportPhaseState = {
          phase: "import",
          completed: 0,
          total: sources.length,
          startedAt,
        };
        const result = await importBatch(
          sources.map((source) => source.file),
          parser,
          sink,
          {
            signal,
            lease,
            onFileComplete: (completion) => {
              const { file } = completion;
              if ("descriptor" in completion) {
                const { descriptor } = completion;
                const associations = associateSources(sourcesOf(file), file, descriptor);
                history.getState().add([descriptor], associations);
              } else if (completion.status === "failed" && !otherCampaign.has(file)) {
                for (const { entry } of sourcesOf(file))
                  recordFailure(entry, completion.error, file);
              }
            },
            onActiveFiles: (active) => {
              if (signal.aborted) return;
              history.setState({
                analyzingEntryIds: active.flatMap((file) =>
                  sourcesOf(file).flatMap(({ entry }) => (currentEntry(entry) ? [entry.id] : [])),
                ),
              });
            },
            onProgress: ({ completed, total, fileName, active }) => {
              phase = {
                ...phase,
                completed,
                concurrency: Math.max(phase.concurrency ?? 1, active),
              };
              const now = performance.now();
              if (completed === total || now - lastProgress > 150) {
                lastProgress = now;
                history.setState({
                  progress: {
                    completed: completed + unavailable,
                    total: total + unavailable,
                    startedAt,
                    fileName,
                    phase,
                  },
                });
              }
            },
            // A save of another campaign does not use the memory of this analysis.
            refuseOutput: ({ descriptor }, file) => {
              if (descriptor.campaignId === playthroughId) return null;
              // The local save remembers its campaign, so navigation does not show it here.
              otherCampaign.add(file);
              const ids = Object.keys(associateSources(sourcesOf(file), file, descriptor));
              history.setState((state) => ({
                failedSources: Object.fromEntries(
                  Object.entries(state.failedSources).filter(([id]) => !ids.includes(id)),
                ),
              }));
              return "belongs to another campaign; not analyzed with this campaign.";
            },
          },
        );
        issues.push(...result.failures.map(({ fileName, error }) => `${fileName}: ${error}`));
        if (result.memoryFull) {
          const refused = result.outcomes.refused + result.outcomes.unprocessed;
          const saves = refused === 1 ? "1 save was" : `${refused} saves were`;
          issues.push(`${result.memoryFull} ${saves} not analyzed.`);
          // Do not parse more saves that cannot fit. The end of the session frees the memory.
          if (!signal.aborted) history.getState().pauseAnalysis(playthroughId, "memory");
        }
      }
    } catch (error) {
      if (signal.aborted) return;
      // The uploads are still unread, and would be read again at once.
      if (uploads.length) history.getState().pauseAnalysis(playthroughId, "failed");
      else issues.push(String(error));
    } finally {
      lease.release();
      history.setState((state) => ({
        progress: null,
        analyzingEntryIds: [],
        ...(uploads.length && { analyzingUploadIds: [] }),
        cancel: null,
        // What ended the session, such as another campaign, owns the notices now.
        ...(!uploads.length &&
          !session.aborted && {
            issues: signal.aborted ? [...new Set([...state.issues, ...issues])] : issues,
          }),
      }));
    }
  };
}
