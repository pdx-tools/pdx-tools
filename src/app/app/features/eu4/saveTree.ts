import { useEffect } from "react";
import { create } from "zustand";
import { compareWritten } from "@/features/campaign/keptSaves";
import type { SaveParents } from "@/features/campaign/lines";
import { isUnread, localSaveRegistry } from "@/features/campaign/localSaves";
import type { OpenSave, PlaythroughId } from "@/features/campaign/types";
import { captureException } from "@/lib/captureException";
import { isAnalysisPaused } from "@/features/campaign/analysis/analysisState";
import { useEu4History } from "./analysis/store";
import { getEu4Worker } from "./worker/getEu4Worker";

/** The last tree. It outlives a step to another route. */
const useTree = create<{ playthroughId: PlaythroughId | null; parents: SaveParents }>()(() => ({
  playthroughId: null,
  parents: new Map(),
}));

/**
 * How the local saves of the open campaign follow from each other, or null
 * until the history of each is known. Analysis reads the campaign when the
 * browser lacks the history of one. A save that comes later has no place until
 * it is read too.
 */
export function useSaveParents(open: OpenSave | null): SaveParents | null {
  const playthroughId = open?.playthroughId ?? null;
  const entries = localSaveRegistry.useEntries();
  const failed = useEu4History((state) => state.failedSources);
  const paused = useEu4History((state) => isAnalysisPaused(state, playthroughId));

  useEffect(() => {
    const listed = entries.filter((x) => x.game === "eu4");
    if (playthroughId === null || listed.some(isUnread)) return;
    const saves = listed.flatMap(({ id, file, identity, history }) =>
      identity?.playthroughId === playthroughId ? [{ id, file, identity, history }] : [],
    );
    if (saves.length < 2) return;
    if (saves.some((x) => x.history === null && !(x.id in failed))) {
      const { analysisEnabledCampaigns, enableAnalysis } = useEu4History.getState();
      if (!paused && !analysisEnabledCampaigns.includes(playthroughId))
        enableAnalysis(playthroughId);
      return;
    }

    const known = saves
      .flatMap(({ history, ...x }) => (history ? [{ ...x, history }] : []))
      .sort(compareWritten);
    let left = false;
    void getEu4Worker()
      .eu4SaveTree(known.map((x) => x.history))
      .then((tree) => {
        if (left) return;
        if (tree.kind === "stale") {
          localSaveRegistry.dropHistory(tree.value.map((i) => known[i].id));
          return;
        }
        const parents = new Map(
          tree.value.map((parent, i) => [known[i].id, parent == null ? null : known[parent].id]),
        );
        useTree.setState({ playthroughId, parents });
      })
      .catch((error: unknown) => captureException(error, { tags: { msg: "save-tree" } }));
    return () => {
      left = true;
    };
  }, [entries, playthroughId, failed, paused]);

  const tree = useTree();
  return playthroughId !== null && tree.playthroughId === playthroughId ? tree.parents : null;
}
