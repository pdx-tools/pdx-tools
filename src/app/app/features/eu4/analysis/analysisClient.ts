import { analysisSessionHandlers } from "@/features/campaign/analysis/analysisState";
import { createAnalysisWorker } from "@/features/campaign/analysis/workerClient";
import type { Eu4AnalysisStore } from "@/wasm/wasm_eu4";
import { useEu4History } from "./store";

const { onFailure, onRelease } = analysisSessionHandlers(useEu4History);

/** The EU4 analysis session of this tab. */
export const eu4Analysis = createAnalysisWorker<Eu4AnalysisStore>({
  session: "eu4",
  start: () => new Worker(new URL("./analysis-worker.ts", import.meta.url), { type: "module" }),
  onFailure,
  onRelease: () => {
    onRelease?.();
    // The memory is free again, so a campaign that it stopped reads once it opens again.
    useEu4History.setState(({ pausedCampaigns }) => ({
      pausedCampaigns: Object.fromEntries(
        Object.entries(pausedCampaigns).filter(([, reason]) => reason !== "memory"),
      ),
    }));
  },
});
