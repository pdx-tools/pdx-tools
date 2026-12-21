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
 * Keep the analysis session on the open campaign, and analyze its local
 * saves: those whose history the browser lacks, and all of them once the
 * player opened the campaign sheet. The sheet reads uploads, and a failed file
 * waits until it changes.
 */
export function Eu4CampaignAnalysis() {
  const playthroughId = useEu4Meta().playthroughId;
  const saves = localSaveRegistry.useCampaign("eu4", playthroughId);
  const wanted = useEu4History(
    (state) => !!playthroughId && state.analysisEnabledCampaigns.includes(playthroughId),
  );
  const pending = useCallback(() => {
    const { sources, snapshots } = useEu4History.getState();
    const stored = new Set(snapshots.map((snapshot) => snapshot.id));
    // One save has nothing to follow from, and the tree waits until every file is read and copied.
    if (!wanted && (saves.length < 2 || localSaveRegistry.entries().some(isUnread))) return [];
    return saves.filter(
      (x) =>
        (wanted || x.history === null) &&
        x.problem === null &&
        !isUnread(x) &&
        !isEntryAnalyzed(x, sources, stored),
    );
  }, [saves, wanted]);
  useCampaignAutoAnalysis({
    history: useEu4History,
    claim: eu4Analysis.claim,
    playthroughId,
    enabled: true,
    pending,
    analyze: analyzeEu4Campaign,
  });
  return null;
}
