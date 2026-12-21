import { useCallback, useMemo } from "react";
import { useCampaignNavigation } from "@/features/campaign/CampaignProvider";
import { useCampaignAutoAnalysis } from "@/features/campaign/analysis/autoAnalysis";
import { useEu4Meta } from "../store";
import { eu4Analysis } from "./analysisClient";
import { analyzeEu4Campaign } from "./analyzeCampaign";
import { pendingEntries } from "./campaignSaves";
import { useEu4History } from "./store";

/**
 * Keep the analysis session on the open campaign, and analyze its local
 * saves: those whose history the browser lacks, and all of them once the
 * player opened the campaign sheet. The sheet reads uploads, and a failed file
 * waits until it changes.
 */
export function Eu4CampaignAnalysis() {
  const nav = useCampaignNavigation();
  const playthroughId = useEu4Meta().playthroughId;
  const saves = useMemo(() => nav?.saves ?? [], [nav?.saves]);
  const wanted = useEu4History(
    (state) => !!playthroughId && state.analysisEnabledCampaigns.includes(playthroughId),
  );
  const pending = useCallback(() => {
    const unread = pendingEntries(saves, useEu4History.getState());
    if (wanted) return unread;
    // One save has nothing to follow from.
    const several = saves.filter((x) => x.source.kind === "local").length > 1;
    return several ? unread.filter((x) => x.history === null) : [];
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
