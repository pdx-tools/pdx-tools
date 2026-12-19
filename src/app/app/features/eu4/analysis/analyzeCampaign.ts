import { campaignAnalyzer } from "@/features/campaign/analysis/analyzeCampaign";
import { watchedWriteImporter } from "@/features/campaign/analysis/watchedWrite";
import { fetchOk } from "@/lib/fetch";
import { eu4Analysis } from "./analysisClient";
import { eu4ParserAdapter, isEu4SaveName } from "./parserAdapter";
import { useEu4History } from "./store";

/** A download that takes longer has stalled. It fails, as it would hold every other import. */
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;

/** Analyze local campaign entries, then uploads, without opening a save or controlling navigation. */
export const analyzeEu4Campaign = campaignAnalyzer({
  history: useEu4History,
  analysis: eu4Analysis,
  parser: eu4ParserAdapter,
  // One save for each date, the latest read.
  replaceSameDate: true,
  download: async ({ saveId, name }, signal) => {
    const response = await fetchOk(`/api/saves/${encodeURIComponent(saveId)}/file`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]),
    });
    // A renamed upload keeps its bytes, so the parser gets an EU4 file name.
    const fileName = isEu4SaveName(name) ? name : `${name}.eu4`;
    return new File([await response.blob()], fileName);
  },
});

/** Keep the figures of each write of a watched file. */
export const importEu4Write = watchedWriteImporter({
  history: useEu4History,
  analysis: eu4Analysis,
  parser: eu4ParserAdapter,
});
