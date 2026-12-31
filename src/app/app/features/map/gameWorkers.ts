import { proxy, releaseProxy, transfer } from "comlink";
import type { ProxyMarked } from "comlink";
import type { NewMap } from "@/features/engine/gameSession";
import type { LogLevel } from "@/lib/isDeveloper";
import { trackWorker } from "@/lib/sentryWorker";
import type { WasmViewportInsets } from "@/wasm/wasm_pdx_map";
import { fetchBundle, guardRelease, mapControls, startMapWorker } from "./map-adapter";
import type { MapEngine } from "./map-adapter";

export interface GameFiles {
  /** "major.minor" */
  version: string;
  urls: { game: string; map: string };
}

type Progress = (increment: number, stage: string) => void;

/** What the worker of a game tells while it opens a save */
export interface LoadSteps {
  /**
   * The files for a save of `version`, or null without any. When false, the map that shows is of
   * other files, and the load gives null.
   */
  chooseFiles: (files: GameFiles | null, version: string) => Promise<boolean>;
  onProgress: Progress;
}

interface LoadedSave {
  hasMap: () => Promise<boolean>;
  [releaseProxy]: () => void;
}

interface GameWorker<Save> {
  initialize: (port: MessagePort, level: LogLevel) => Promise<void>;
  loadSave: (file: File, steps: LoadSteps & ProxyMarked) => Promise<Save | null>;
}

interface OpenRequest {
  file: Promise<File>;
  /** Null when the save goes on the map that is there */
  map: NewMap | null;
  namesVisible: boolean;
  onProgress: Progress;
}

/** The worker of a game and that of its map, which the saves of a campaign share */
export function startGameWorkers<Save extends LoadedSave>(raw: Worker, game: GameWorker<Save>) {
  trackWorker(raw);
  const { raw: rawMap, map: mapWorker } = startMapWorker(game);
  /** Null while no save has a map */
  let started: { engine: MapEngine; version: string } | null = null;

  const loadFirst = async (
    { canvas, ...map }: NewMap,
    { file, namesVisible, onProgress }: OpenRequest,
  ) => {
    const mapUrl = Promise.withResolvers<string>();
    const engine = mapWorker.createMapEngine(
      transfer({ canvas, namesVisible, ...map }, [canvas]),
      proxy({ mapBundle: { fetch: async () => fetchBundle(await mapUrl.promise) }, onProgress }),
    );
    // It is awaited only for a save with a map.
    engine.catch(() => {});

    let files = null as GameFiles | null;
    const save = await game.loadSave(
      await file,
      proxy<LoadSteps>({
        chooseFiles: async (chosen, version) => {
          files = chosen;
          // The map of another version is of use only if the land did not change.
          if (chosen && version.startsWith(`${chosen.version}.`)) mapUrl.resolve(chosen.urls.map);
          return true;
        },
        onProgress,
      }),
    );
    if (save && files && (await save.hasMap())) {
      mapUrl.resolve(files.urls.map);
      started = { engine: await engine, version: files.version };
    }
    return save;
  };

  const loadNext = async (file: File) => {
    const version = started?.version;
    if (!version) return null;
    const save = await game.loadSave(
      file,
      proxy<LoadSteps>({
        chooseFiles: async (files) => files?.version === version,
        onProgress: () => {},
      }),
    );
    if (!save || (await save.hasMap())) return save;
    save[releaseProxy]();
    return null;
  };

  return {
    /** Null when the save cannot go on the map that is there */
    open: async (request: OpenRequest) => {
      const save = request.map
        ? await loadFirst(request.map, request)
        : await loadNext(await request.file);
      if (!save) return null;

      // The page can hold a save for a moment after the next one took its place.
      let isReleased = false;
      const engine = started?.engine ?? null;
      const controls = engine && mapControls(engine, () => isReleased);
      return {
        queries: guardRelease(
          save,
          () => isReleased,
          () => Promise.reject(new DOMException("The save was released", "AbortError")),
        ),
        /** Null for a save that does not fit the map */
        map: engine &&
          controls && {
            ...controls,
            frame: (find: () => Promise<number[]>, insets: WasmViewportInsets) =>
              controls.frame(async () => ({ groups: [await find()] }), withSurroundings(insets)),
            screenshot: (caption: ImageBitmap, fullResolution: boolean) =>
              engine.generateWorldScreenshot(fullResolution, transfer(caption, [caption])),
          },
        release: () => {
          if (isReleased) return;
          isReleased = true;
          save[releaseProxy]();
        },
      };
    },
    terminate: () => {
      raw.terminate();
      rawMap.terminate();
    },
  };
}

/** Insets that leave a half more land around what is framed: its neighbors say where it is. */
function withSurroundings({ left, right, top, bottom }: WasmViewportInsets): WasmViewportInsets {
  const x = (window.innerWidth - left - right) / 6;
  const y = (window.innerHeight - top - bottom) / 6;
  return { left: left + x, right: right + x, top: top + y, bottom: bottom + y };
}
