import { useEffect } from "react";
import { create } from "zustand";
import type { SaveParents } from "@/features/campaign/lines";
import { isUnread, localSaveRegistry } from "@/features/campaign/localSaves";
import type { LocalSaveEntry } from "@/features/campaign/localSaves";
import type { OpenSave, PlaythroughId } from "@/features/campaign/types";
import { captureException } from "@/lib/captureException";
import { getEu4Worker } from "./worker/getEu4Worker";

/**
 * How saves of one campaign follow from each other, by their histories. They
 * are in the order that the game wrote them. One without a history has no place.
 */
export async function saveParents(saves: readonly LocalSaveEntry[]): Promise<SaveParents> {
  const known = saves.flatMap(({ id, history }) => (history ? [{ id, history }] : []));
  const tree = await getEu4Worker().eu4SaveTree(known.map((x) => x.history));
  return new Map(tree.map((parent, i) => [known[i].id, parent == null ? null : known[parent].id]));
}

/** The last tree. It outlives a step to another route. */
const useTree = create<{ playthroughId: PlaythroughId | null; parents: SaveParents }>()(() => ({
  playthroughId: null,
  parents: new Map(),
}));

/**
 * How the local saves of the open campaign follow from each other, or null
 * until each is read. A save that comes later has no place until it is read too.
 */
export function useSaveParents(open: OpenSave | null): SaveParents | null {
  const playthroughId = open?.playthroughId ?? null;
  const saves = localSaveRegistry.useCampaign("eu4", playthroughId);
  const unread = localSaveRegistry.useEntries().some((x) => x.game === "eu4" && isUnread(x));

  useEffect(() => {
    if (unread || saves.length < 2) return;
    let left = false;
    void saveParents(saves)
      .then((parents) => {
        if (!left) useTree.setState({ playthroughId, parents });
      })
      .catch((error: unknown) => captureException(error, { tags: { msg: "save-tree" } }));
    return () => {
      left = true;
    };
  }, [saves, unread, playthroughId]);

  const tree = useTree();
  return playthroughId !== null && tree.playthroughId === playthroughId ? tree.parents : null;
}
