import { useEffect } from "react";
import { create } from "zustand";
import type { SaveParents } from "@/features/campaign/lines";
import { isUnread, localSaveRegistry } from "@/features/campaign/localSaves";
import type { LocalSaveEntry } from "@/features/campaign/localSaves";
import type { OpenSave, PlaythroughId } from "@/features/campaign/types";
import { captureException } from "@/lib/captureException";
import { useEu4History } from "./analysis/store";
import { getEu4Worker } from "./worker/getEu4Worker";

/** The last tree. It outlives a step to another route. */
const useTree = create<{ playthroughId: PlaythroughId | null; parents: SaveParents }>()(() => ({
  playthroughId: null,
  parents: new Map(),
}));

/**
 * How the local saves of the open campaign follow from each other, or null
 * until the history of each that can be read is known. Analysis reads the saves whose history
 * the browser lacks. A save that comes later has no place until it is read too.
 */
export function useSaveParents(open: OpenSave | null): SaveParents | null {
  const playthroughId = open?.playthroughId ?? null;
  const saves = localSaveRegistry.useCampaign("eu4", playthroughId);
  const unread = localSaveRegistry.useEntries().some((x) => x.game === "eu4" && isUnread(x));
  const failed = useEu4History((state) => state.failedSources);

  useEffect(() => {
    if (unread || saves.length < 2) return;
    const waits = (x: LocalSaveEntry) => !x.history && x.problem === null && !(x.id in failed);
    if (saves.some(waits)) return;
    const known = saves.flatMap(({ id, history }) => (history ? [{ id, history }] : []));
    let left = false;
    void getEu4Worker()
      .eu4SaveTree(known.map((x) => x.history))
      .then((tree) => {
        if (left) return;
        const parents = new Map(
          tree.map((parent, i) => [known[i].id, parent == null ? null : known[parent].id]),
        );
        useTree.setState({ playthroughId, parents });
      })
      .catch((error: unknown) => captureException(error, { tags: { msg: "save-tree" } }));
    return () => {
      left = true;
    };
  }, [saves, unread, playthroughId, failed]);

  const tree = useTree();
  return playthroughId !== null && tree.playthroughId === playthroughId ? tree.parents : null;
}
