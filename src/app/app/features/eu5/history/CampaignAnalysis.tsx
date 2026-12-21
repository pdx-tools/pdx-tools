import { useCallback } from "react";
import { useIsCampaignAnalysisEnabled } from "@/features/eu5/history/useIsCampaignAnalysisEnabled";
import { localSaveRegistry } from "@/features/campaign/localSaves";
import type { LocalSaveEntry } from "@/features/campaign/localSaves";
import {
  isEntryAnalyzed,
  useCampaignAutoAnalysis,
} from "@/features/campaign/analysis/autoAnalysis";
import { useEu5PlaythroughId } from "../store";
import { eu5Analysis } from "./analysisClient";
import { analyzeCampaign } from "./analyzeCampaign";
import { useHistory } from "./store";

export function pendingCampaignAnalysis(entries: readonly LocalSaveEntry[], playthroughId: string) {
  const history = useHistory.getState();
  const stored = new Set(history.snapshots.map((row) => row.id));
  return entries
    .filter((entry) => !isEntryAnalyzed(entry, history.sources, stored))
    .filter(
      (entry) =>
        entry.game === "eu5" && (!entry.identity || entry.identity.playthroughId === playthroughId),
    );
}

/** Analyze newly selected files in the background while campaign navigation stays available. */
export function CampaignAnalysis() {
  const entries = localSaveRegistry.useEntries();
  const featureEnabled = useIsCampaignAnalysisEnabled();
  const playthroughId = useEu5PlaythroughId();
  const enabled = useHistory(
    (state) =>
      featureEnabled && !!playthroughId && state.analysisEnabledCampaigns.includes(playthroughId),
  );
  const pending = useCallback(
    () => (playthroughId ? pendingCampaignAnalysis(entries, playthroughId) : []),
    [entries, playthroughId],
  );
  useCampaignAutoAnalysis({
    history: useHistory,
    claim: eu5Analysis.claim,
    playthroughId,
    enabled,
    pending,
    analyze: analyzeCampaign,
  });
  return null;
}
