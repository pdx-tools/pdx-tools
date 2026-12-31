import { currentColorScheme } from "@/components/atlas/colorScheme";
import { campaignTransitions } from "@/features/campaign/transitions";
import { toPlaythroughId } from "@/features/campaign/types";
import type { LocalSaveRef } from "@/features/campaign/types";
import type { SessionGame } from "@/features/engine/gameSession";
import type { MapView } from "@/wasm/wasm_hoi4";
import { createEngine, startHoi4Workers } from "../game-adapter";
import { openingView } from "../openingView";
import { ALL_LAYERS, carriedView, createHoi4Store, openingOf, showLayers } from "./hoi4Store";
import type { Hoi4Carry, Hoi4Store } from "./hoi4Store";

/** A save as it was read: a file handle gives a `File`, which later reads take again. */
export interface Hoi4SaveData {
  save: Extract<LocalSaveRef, { kind: "file" }>;
}

export const hoi4Game: SessionGame<LocalSaveRef, Hoi4SaveData, Hoi4Store> = {
  game: "hoi4",
  isSame: (a, b) => a.file === b.file,
  readSave: async (input) => {
    const file = input.kind === "handle" ? await input.file.getFile() : input.file;
    return { save: { kind: "file", file } };
  },
  createWorkers: () => {
    const workers = startHoi4Workers();
    return {
      load: async ({ input, source, map, previous, onProgress }) => {
        const opened = await workers.open({
          file: source.then(({ save }) => save.file),
          map,
          namesVisible: previous?.getState().layers.names ?? true,
          onProgress,
        });
        if (opened === null) return null;

        const engine = await createEngine(opened, map !== null);
        const { summary } = engine.info;
        const { save: saveInput } = await source;
        // A step that failed comes back without a carried view, and to the save as it was.
        let kept: Hoi4Carry | null = previous && carriedView(previous);
        let store: Hoi4Store | null = null;
        return {
          prepare: async () => {
            const playthroughId = toPlaythroughId(summary.campaignId ?? "");
            kept = campaignTransitions.takeView("hoi4", playthroughId) ?? kept;
            const layers = kept?.layers ?? ALL_LAYERS;
            const view: MapView = {
              // At peace most land has no faction.
              mode: kept?.mode ?? (summary.isAtWar ? "factions" : "political"),
              ...openingOf(summary, kept),
              city: undefined,
              isDark: currentColorScheme() === "dark",
            };
            const legend = await engine.queries.setView(view);
            if (engine.map) showLayers(engine.map, layers);
            store = createHoi4Store({
              engine,
              input,
              saveInput,
              playthroughId,
              view,
              legend,
              layers,
              insetOpen: kept?.insetOpen ?? true,
            });
            return store;
          },
          show: engine.show,
          placeCamera: async () =>
            openingView(engine, kept?.viewport ?? null, openingOf(summary, kept).country),
          dispose: () => {
            engine.release();
            store?.setState({ hover: null });
          },
        };
      },
      terminate: () => workers.terminate(),
    };
  },
};
