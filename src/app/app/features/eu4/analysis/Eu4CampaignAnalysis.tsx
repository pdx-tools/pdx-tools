import { useCallback } from "react";
import {
  isEntryAnalyzed,
  useCampaignAutoAnalysis,
} from "@/features/campaign/analysis/autoAnalysis";
import { isUnread, localSaveRegistry } from "@/features/campaign/localSaves";
import { useEu4Meta } from "../store";
import { eu4Analysis } from "./analysisClient";
import { analyzeEu4Campaign } from "./analyzeCampaign";
import { useEu4History } from "./store";

/**
 * Keep the analysis session on the open campaign, and analyze its local saves
 * once the player opened the campaign sheet, which reads uploads. A failed file
 * waits until it changes.
 */
export function Eu4CampaignAnalysis() {
  const playthroughId = useEu4Meta().playthroughId;
  const saves = localSaveRegistry.useCampaign("eu4", playthroughId);
  // Analysis and the first read of saves each take as much memory as they may.
  const reading = localSaveRegistry.useEntries().some((x) => x.game === "eu4" && isUnread(x));
  const wanted = useEu4History(
    (state) => !!playthroughId && state.analysisEnabledCampaigns.includes(playthroughId),
  );
  const pending = useCallback(() => {
    const { sources, snapshots } = useEu4History.getState();
    const stored = new Set(snapshots.map((snapshot) => snapshot.id));
    return saves.filter((x) => x.problem === null && !isEntryAnalyzed(x, sources, stored));
  }, [saves]);
  useCampaignAutoAnalysis({
    history: useEu4History,
    claim: eu4Analysis.claim,
    playthroughId,
    enabled: wanted && !reading,
    pending,
    analyze: analyzeEu4Campaign,
  });
  return null;
}
