import { useCallback } from "react";
import { localSaveAnalysisStatus } from "@/features/campaign/analysis/saveStatus";
import type { CampaignSave } from "@/features/campaign/types";
import type { SaveAnalysisStatus } from "@/features/campaign/saveAnalysisPresentation";
import { useMapHistory } from "./context";
import { useHistory } from "./store";

/** Where the campaign analysis is with a save; undefined for a save that it does not read */
export function useSaveAnalysisStatus(): (save: CampaignSave) => SaveAnalysisStatus | undefined {
  const readyIds = useMapHistory()?.readyIds;
  const sources = useHistory((state) => state.sources);
  const failedSources = useHistory((state) => state.failedSources);
  const analyzingEntryIds = useHistory((state) => state.analyzingEntryIds);
  return useCallback(
    (save) =>
      localSaveAnalysisStatus(save, { sources, failedSources, analyzingEntryIds }, readyIds),
    [sources, failedSources, analyzingEntryIds, readyIds],
  );
}
