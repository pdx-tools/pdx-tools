import { IMPORT_BUSY_ERROR, analysisAdmission } from "@/features/campaign/analysis/admission";
import { isAnalysisPaused } from "@/features/campaign/analysis/analysisState";
import type { CampaignUpload } from "@/features/campaign/analysis/analyzeCampaign";
import { analyzeEu4Campaign } from "./analyzeCampaign";
import { useEu4History } from "./store";

/**
 * Download and read the campaign's uploads, a batch at a time, until `next`
 * has none. Each batch waits for any other import to end, such as of the local
 * saves or a watched write. An abort or a pause starts no more batches, but
 * one that runs ends by itself.
 */
export async function readEu4Uploads(
  playthroughId: string,
  next: () => CampaignUpload[],
  signal: AbortSignal,
) {
  for (;;) {
    await analysisAdmission().idle();
    // What else waited goes first. Local saves start from an effect, so it takes a task.
    await new Promise((resolve) => setTimeout(resolve));
    if (signal.aborted || isAnalysisPaused(useEu4History.getState(), playthroughId)) return;
    const uploads = next();
    if (!uploads.length) return;
    try {
      await analyzeEu4Campaign([], playthroughId, uploads);
    } catch (error) {
      if (!(error instanceof Error && error.name === IMPORT_BUSY_ERROR)) throw error;
    }
  }
}
