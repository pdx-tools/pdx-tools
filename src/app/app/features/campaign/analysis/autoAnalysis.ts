import { useEffect, useRef, useState } from "react";
import { useStore } from "zustand";
import type { LocalSaveEntry } from "@/features/campaign/localSaves";
import { IMPORT_BUSY_ERROR, analysisAdmission } from "./admission";
import { isAnalysisPaused } from "./analysisState";
import { IMPORT_LIMIT } from "./analyzeCampaign";
import type { AnalysisHistory, CampaignAnalysisState } from "./analysisState";
import type { SnapshotDescriptor } from "./descriptor";

/**
 * True when analysis has the snapshot of the entry. The store keeps only the
 * snapshots of the claimed campaign.
 */
export const isEntryAnalyzed = (
  entry: LocalSaveEntry,
  sources: CampaignAnalysisState["sources"],
  stored: ReadonlySet<string>,
) => stored.has(sources[entry.id]);

/**
 * Analyze new saves of an enabled campaign in the background while campaign
 * navigation stays available. The session keeps one campaign, so a change
 * of campaign claims it, and each visit starts again.
 */
export function useCampaignAutoAnalysis<D extends SnapshotDescriptor>({
  history,
  claim,
  playthroughId,
  featureEnabled,
  pending,
  analyze,
}: {
  history: AnalysisHistory<D>;
  claim: (campaignId: string) => void;
  playthroughId: string | null;
  featureEnabled: boolean;
  /** The unread local saves of the campaign. Changes run it again. */
  pending: () => LocalSaveEntry[];
  analyze: (entries: LocalSaveEntry[], playthroughId: string) => Promise<void>;
}) {
  const paused = useStore(history, (state) => isAnalysisPaused(state, playthroughId));
  const progress = useStore(history, (state) => state.progress);
  const enabled = useStore(
    history,
    (state) => !!playthroughId && state.analysisEnabledCampaigns.includes(playthroughId),
  );
  // The entries that this visit tried to analyze.
  const attempted = useRef(new Set<string>());
  // Counts the waits for another import, such as of uploads, to end.
  const [waits, setWaits] = useState(0);
  useEffect(() => {
    if (!playthroughId) return;
    attempted.current = new Set();
    claim(playthroughId);
  }, [playthroughId, claim]);
  // A resume reads again what a stop or a failure left unread.
  const wasPaused = useRef(paused);
  useEffect(() => {
    if (wasPaused.current && !paused) attempted.current = new Set();
    wasPaused.current = paused;
  }, [paused]);
  useEffect(() => {
    if (!featureEnabled || !enabled || !playthroughId || progress || paused) return;
    // A file that failed waits for a manual retry.
    const { failedSources } = history.getState();
    const entries = pending()
      .filter((entry) => !attempted.current.has(entry.id))
      .filter((entry) => !(entry.id in failedSources))
      .slice(0, IMPORT_LIMIT);
    if (!entries.length) return;
    for (const entry of entries) attempted.current.add(entry.id);
    void analyze(entries, playthroughId).catch((error) => {
      if (error instanceof Error && error.name === IMPORT_BUSY_ERROR) {
        // Not attempted: try these again when the other import ends.
        for (const entry of entries) attempted.current.delete(entry.id);
        void analysisAdmission()
          .idle()
          .then(() => setWaits((x) => x + 1));
        return;
      }
      history.setState({ issues: [String(error)] });
    });
  }, [pending, playthroughId, progress, paused, featureEnabled, enabled, analyze, history, waits]);
}
