import { captureException } from "@/lib/captureException";
import { createGameSessions } from "@/features/engine/gameSession";
import type { GameSave, LoadRequest } from "@/features/engine/gameSession";
import { campaignTransitions } from "@/features/campaign/transitions";
import type { Eu5Carry } from "../campaignCarry";
import { Eu5GameAdapter } from "../game-adapter";
import { openEngine, readSaveData } from "../ui-engine";
import type { AppEngine, OpenedSave } from "../ui-engine";
import { createEu5Store, eu5ViewState, isGroupSave } from "./eu5Store";
import type { Eu5Store } from "./eu5Store";
import { sameEu5Save } from "./types";
import type { Eu5SaveData, Eu5SaveInput } from "./types";

export const eu5Sessions = createGameSessions<Eu5SaveInput, Eu5SaveData, Eu5Store>({
  game: "eu5",
  isSame: sameEu5Save,
  inputOf: (input) => (input?.kind === "eu5" ? input.data : null),
  readSave: readSaveData,
  createWorkers: () => {
    const workers = Eu5GameAdapter.create();
    return {
      load: (request) => loadSave(workers, request),
      terminate: () => workers.terminate(),
    };
  },
});

export const {
  step: stepEu5Session,
  subscribe: subscribeEu5Session,
  activeStore: activeEu5Store,
  useSession: useLoadEu5,
} = eu5Sessions;

async function loadSave(
  workers: Eu5GameAdapter,
  { input, source, map, previous, onProgress }: LoadRequest<Eu5SaveInput, Eu5SaveData, Eu5Store>,
): Promise<GameSave<Eu5Store> | null> {
  // A new map keeps the names setting of the map it replaces.
  const mapNamesVisible = previous?.getState().appState.mapNamesVisible ?? true;
  const game = map
    ? await workers.start({ ...map, namesVisible: mapNamesVisible, save: source }, onProgress)
    : await workers.load(await source);
  if (game === null) return null;

  const { save: saveInput } = await source;
  const before = map ? null : previous;
  const settings = {
    mapNamesVisible,
    ...(before && { ownerBordersEnabled: before.getState().appState.ownerBordersEnabled }),
  };
  const view = before && eu5ViewState(before);
  let engine: AppEngine | null = null;
  let viewport: Eu5Carry["viewport"] = null;
  return {
    prepare: async () => {
      const opened = await openEngine(game, settings);
      engine = opened.engine;

      const carry = campaignTransitions.takeView("eu5", opened.playthroughId);
      viewport = carry?.viewport ?? null;
      const openedOnPlayers = await openView(opened, carry);
      return createEu5Store({
        opened,
        input,
        saveInput,
        view: view ?? { insetOpen: carry?.insetOpen },
        openedOnPlayers,
      });
    },
    show: () => game.show(),
    placeCamera: async () => {
      if (viewport !== null) await game.fitWorldRect(viewport);
    },
    dispose: () => (engine ? engine.destroy() : game.release()),
  };
}

/**
 * A campaign step keeps the view of the save before it, also when nothing
 * is selected. Otherwise a group's save opens on the players. Returns true
 * when the save opened on the players.
 */
async function openView({ engine, players }: OpenedSave, carry: Eu5Carry | null): Promise<boolean> {
  if (carry !== null) {
    try {
      engine.trigger.setMapNamesVisible(carry.mapNames);
      await engine.trigger.restoreCampaignView(carry);
    } catch (error) {
      captureException(error, { tags: { msg: "campaign-carry" } });
    }
    return false;
  }
  if (!isGroupSave(players)) return false;
  try {
    await engine.commands.selectPlayers();
  } catch (error) {
    captureException(error, { tags: { msg: "open-on-players" } });
    return false;
  }
  return true;
}
