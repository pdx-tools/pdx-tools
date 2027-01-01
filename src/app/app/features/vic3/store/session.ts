import { campaignTransitions } from "@/features/campaign/transitions";
import { toPlaythroughId } from "@/features/campaign/types";
import type { LocalSaveRef } from "@/features/campaign/types";
import type { SessionGame } from "@/features/engine/gameSession";
import { readOpened, startVic3Workers } from "../game-adapter";
import { captureVic3Carry } from "../campaignCarry";
import type { Vic3Carry } from "../campaignCarry";
import { isSameSave } from "../types";
import type { Vic3SaveData } from "../types";
import { createVic3Store, paintFirst } from "./vic3Store";
import type { Vic3Store } from "./vic3Store";
import { openingView, restoreView } from "./view";

const DEFAULTS = { namesVisible: true, bordersVisible: true, insetOpen: true };

export const vic3Game: SessionGame<LocalSaveRef, Vic3SaveData, Vic3Store> = {
  game: "vic3",
  isSame: isSameSave,
  readSave: async (ref) => ({
    save: ref.kind === "file" ? ref : { kind: "file", file: await ref.file.getFile() },
  }),
  createWorkers: () => {
    const workers = startVic3Workers();
    return {
      load: async ({ input, source, map: newMap, previous, onProgress }) => {
        const opened = await workers.open({
          file: source.then(({ save }) => save.file),
          map: newMap,
          namesVisible: previous?.getState().namesVisible ?? true,
          onProgress,
        });
        if (opened === null) return null;

        const isNewMap = newMap !== null;
        const { save: saveInput } = await source;
        const loaded = await readOpened(opened);
        const { save, map } = loaded;
        // A step that failed comes back without a carried view, and to the save as it was.
        const kept = previous && {
          playthroughId: previous.getState().playthroughId,
          carry: captureVic3Carry(previous),
        };
        let carried: Vic3Carry | null = null;
        let store: Vic3Store | null = null;
        return {
          prepare: async () => {
            const playthroughId = toPlaythroughId(save.playthroughId);
            carried =
              campaignTransitions.takeView("vic3", playthroughId) ??
              (kept?.playthroughId === playthroughId ? kept.carry : null);
            const layers = carried ?? kept?.carry;
            const { namesVisible, bordersVisible, insetOpen } = layers ?? DEFAULTS;
            map?.setInnerBorders(bordersVisible);
            map?.showMapNames(namesVisible);
            store = createVic3Store({
              loaded,
              playthroughId,
              painted: await paintFirst(
                loaded,
                carried ? restoreView(carried.view, save) : openingView(save),
              ),
              input,
              saveInput,
              insetOpen,
              namesVisible,
              bordersVisible,
              hasCamera: !isNewMap || !!carried?.viewport,
            });
            return store;
          },
          show: () => loaded.queries.show(isNewMap),
          placeCamera: async () => {
            if (carried?.viewport) await map?.fitWorldRect(carried.viewport);
          },
          dispose: () => (store ? store.getState().engine.destroy() : loaded.release()),
        };
      },
      terminate: () => workers.terminate(),
    };
  },
};
