import type { CampaignSave } from "@/features/campaign/types";
import type { SaveAnalysisStatus } from "@/features/campaign/saveAnalysisPresentation";
import type { CampaignAnalysisState } from "./analysisState";

/** The analysis status of a local campaign save. Other sources have none. */
export function localSaveAnalysisStatus(
  save: CampaignSave,
  state: Pick<CampaignAnalysisState, "sources" | "failedSources" | "analyzingEntryIds">,
  readyIds: ReadonlySet<string> | undefined,
): SaveAnalysisStatus | undefined {
  if (save.source.kind !== "local" || !save.source.entryId) return undefined;
  // Analysis never includes a save of another campaign, so it never waits for one.
  if (save.membership === "different") return undefined;
  const { entryId } = save.source;
  if (readyIds?.has(state.sources[entryId])) return "ready";
  if (state.analyzingEntryIds.includes(entryId)) return "analyzing";
  return save.problem !== null || entryId in state.failedSources ? "failed" : "pending";
}
