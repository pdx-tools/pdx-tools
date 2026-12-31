import type { CarriedView } from "./campaignCarry";
import { wrap, transfer, proxy, releaseProxy } from "comlink";
import type { Remote } from "comlink";
import type {
  GradientConfig,
  GradientPalette,
  DisplayData,
  MapMode,
  SelectionSummaryData,
  Eu5DateComponents,
  TimelineChange,
  TimelineData,
} from "@/wasm/wasm_eu5";
import type { WasmViewportInsets } from "@/wasm/wasm_pdx_map";
import type { Eu5SaveData } from "./store/types";
import { check } from "@/lib/isPresent";
import { trackWorker } from "@/lib/sentryWorker";
import type * as Eu5WorkerModuleDefinition from "./workers/game/game-module";
import type { NewMap } from "@/features/engine/gameSession";
import { fetchBundle, guardRelease, mapControls, startMapWorker } from "@/features/map/map-adapter";
import type { MapEngine, MapWorker } from "@/features/map/map-adapter";
import type { LocationClickChangeEvent } from "@/features/map/map-module";
import type { SelectionListener } from "./workers/game/game-module";
import type {
  DatePlateColors,
  DatePlateFonts,
  TimelapseFile,
  TimelapseFraming,
  TimelapseFrameLayout,
  TimelapseFrameTiming,
} from "@pdx.tools/timelapse";

import type { BundleUrls } from "./bundleUrls";
import { eu5Bundle } from "./bundleUrls";
type BundleParts = {
  game: Promise<Uint8Array>;
  map: Promise<Uint8Array>;
  loc: Promise<Uint8Array>;
};

// Worker types
export type Eu5WorkerModule = typeof Eu5WorkerModuleDefinition;
export type Eu5Worker = Remote<Eu5WorkerModule>;

export type GameInstance = ReturnType<typeof saveWorker>;
export type PaletteGradients = Record<GradientPalette, string>;
export type { GradientConfig, DisplayData, SelectionSummaryData, TimelineChange, TimelineData };
export type { BoxSelectOverlayRect } from "@/features/map/boxSelect";
export type { CursorHint } from "@/features/map/map-module";

export class Eu5GameAdapter {
  private constructor(
    private eu5RawWorker: Worker,
    private mapRawWorker: Worker,
    private eu5Worker: Eu5Worker,
    private mapWorker: MapWorker,
  ) {}
  public static create(): Eu5GameAdapter {
    const eu5RawWorker = new Worker(new URL("./workers/game/worker.ts", import.meta.url), {
      type: "module",
    });
    trackWorker(eu5RawWorker);
    const eu5Worker = wrap<Eu5Worker>(eu5RawWorker);

    const { raw: mapRawWorker, map: mapWorker } = startMapWorker(eu5Worker);

    return new Eu5GameAdapter(eu5RawWorker, mapRawWorker, eu5Worker, mapWorker);
  }

  /** The map can reuse only the bundles selected for its first save. */
  private bundleVersion: string | null = null;
  private mapEngine: MapEngine | null = null;

  /** Initialize the map and game workers with the first save. */
  async start(
    config: NewMap & {
      namesVisible: boolean;
      /** File reading can run while the map initializes. */
      save: Promise<Eu5SaveData>;
    },
    onProgress?: (increment: number, stage: string) => void,
  ): Promise<GameInstance> {
    // Coordinate part fetching on the main thread. The game worker calls
    // `gameBundle.selectVersion(version)` after parsing save metadata, which
    // eagerly kicks off `game.zip`, `map.zip`, and `loc-en.zip` fetches against
    // the resolved bundle family. Each worker awaits only the parts it needs:
    // the map worker awaits `map.zip`; the game worker awaits `game.zip` to
    // build the workspace and sync map buffers, then awaits
    // `loc-en.zip` to localize before exposing presentation endpoints.
    let resolveBundles: (b: BundleParts) => void;
    const bundlesPromise = new Promise<BundleParts>((resolve) => {
      resolveBundles = resolve;
    });

    const selectVersion = async (version: string) => {
      if (this.bundleVersion !== null) {
        throw new Error(`selectVersion called with ${version} after the map chose a version`);
      }
      const { version: resolved, urls } = eu5Bundle(version);
      this.bundleVersion = resolved;
      resolveBundles({
        game: fetchBundle(urls.game),
        map: fetchBundle(urls.map),
        loc: fetchBundle(urls.loc),
      });
      return resolved;
    };

    const gameBundleApi = {
      selectVersion,
      fetch: async () => (await bundlesPromise).game,
      fetchLocalization: async () => (await bundlesPromise).loc,
    };

    const mapBundleApi = {
      fetch: async () => (await bundlesPromise).map,
    };

    const [saveEngine, mapEngine] = await Promise.all([
      config.save.then(({ save, data }) =>
        this.eu5Worker.loadSave(
          { save, data, hold: false },
          proxy({
            gameBundle: gameBundleApi,
            onProgress: (increment: number, stage: string) => onProgress?.(increment, stage),
          }),
        ),
      ),
      this.mapWorker.createMapEngine(
        transfer(
          {
            canvas: config.canvas,
            namesVisible: config.namesVisible,
            display: config.display,
            inputConfig: config.inputConfig,
            theme: config.theme,
          },
          [config.canvas],
        ),
        proxy({
          mapBundle: mapBundleApi,
          onProgress: (increment: number, stage: string) => onProgress?.(increment, stage),
        }),
      ),
    ]);

    this.mapEngine = mapEngine;
    if (saveEngine === null) {
      throw new Error("The first save did not choose the bundles of the map");
    }
    return saveWorker(saveEngine, mapEngine, this.eu5Worker);
  }

  /**
   * Keep the current map visible until the next save is ready.
   * Return null when a different patch requires a new map.
   */
  async load(
    { save, data }: Eu5SaveData,
    onProgress?: (increment: number, stage: string) => void,
  ): Promise<GameInstance | null> {
    const mapEngine = this.mapEngine;
    if (mapEngine === null) {
      throw new Error("The map has not started");
    }

    let urls: BundleUrls | null = null;
    const selectVersion = async (version: string) => {
      const bundle = eu5Bundle(version);
      if (bundle.version !== this.bundleVersion) return null;
      urls = bundle.urls;
      return bundle.version;
    };

    // Reuse loaded game bundles across compatible saves.
    const gameBundleApi = {
      selectVersion,
      fetch: () => fetchBundle(check(urls, "bundle version not selected").game),
      fetchLocalization: () => fetchBundle(check(urls, "bundle version not selected").loc),
    };

    const saveEngine = await this.eu5Worker.loadSave(
      { save, data, hold: true },
      proxy({
        gameBundle: gameBundleApi,
        onProgress: (increment: number, stage: string) => onProgress?.(increment, stage),
      }),
    );

    return saveEngine === null ? null : saveWorker(saveEngine, mapEngine, this.eu5Worker);
  }

  terminate(): void {
    this.eu5RawWorker.terminate();
    this.mapRawWorker.terminate();
  }
}

type SaveEngine = NonNullable<Awaited<ReturnType<Eu5Worker["loadSave"]>>>;

/** Reads of the open save. */
export type SaveQueries = Pick<
  SaveEngine,
  | "getTable"
  | "getScope"
  | "getCountryDetail"
  | "getMarketGoodDetail"
  | "getPriceHistories"
  | "searchEntities"
  | "melt"
>;

/** Changes to the selection, focus and highlight of the open save. */
export type SaveCommands = Pick<
  SaveEngine,
  | "changeFilter"
  | "dropFilterPart"
  | "setFocusedLocation"
  | "clearFocus"
  | "clearFocusOrSelection"
  | "selectPlayers"
  | "clearSelection"
  | "highlightMapHoverTarget"
  | "clearMapHoverHighlight"
  | "narrowMap"
  | "toneMarkets"
  | "outline"
>;

/** Set to `never` each method that returns a result. */
type WithoutResults<T> = {
  [K in keyof T]: T[K] extends (...args: never[]) => Promise<void> ? T[K] : never;
};

export function saveWorker(saveEngine: SaveEngine, mapEngine: MapEngine, gameWorker: Eu5Worker) {
  // The UI can still hold a save after a save change releases it.
  let isReleased = false;
  const save = guardRelease(
    saveEngine,
    () => isReleased,
    () => Promise.reject(new DOMException("The save was released", "AbortError")),
  );
  const queries: SaveQueries = save;
  // A command on a released save does nothing, so a command must not return a result.
  const commands: WithoutResults<SaveCommands> = guardRelease(
    saveEngine,
    () => isReleased,
    () => Promise.resolve(),
  );

  const map = mapControls(mapEngine, () => isReleased);

  let hoverDisplayCallback: ((data: DisplayData) => void) | null = null;
  let selectionCallback: SelectionListener | null = null;
  saveEngine.onHoverDisplayUpdate(
    proxy((data: DisplayData) => {
      hoverDisplayCallback?.(data);
    }),
  );

  saveEngine.onSelectionUpdate(
    proxy<SelectionListener>((...update) => selectionCallback?.(...update)),
  );

  // Nothing waits for this, because a save that is released in the middle of a
  // call never answers it. The date of the first frame comes after it anyway.
  const setRecording = (recording: boolean) => {
    if (!isReleased) void save.setRecording(recording);
  };

  return {
    ...map,
    queries,
    commands,

    show: () => save.show(),
    getMapLayoutKey: () => save.getMapLayoutKey(),
    connectMapFrames: (id: string, port: MessagePort | null) =>
      save.connectMapFrames(id, port ? transfer(port, [port]) : null),
    presentOverlay: (snapshotId: string, mode: MapMode, token: number) =>
      save.presentOverlay(snapshotId, mode, token),
    stopOverlay: () => save.stopOverlay(),
    // The overlay and the input gate belong to the workers, not to this save.
    clearOverlay: (token: number) => mapEngine.clearOverlay(token),
    setInputGate: (onClick: ((event: LocationClickChangeEvent) => void) | null) =>
      gameWorker.setInputGate(onClick ? proxy(onClick) : null),

    release: () => {
      isReleased = true;
      saveEngine[releaseProxy]();
    },
    getSaveMetadata: () => save.getSaveMetadata(),
    getPaletteGradients: (): Promise<PaletteGradients> => save.getPaletteGradients(),
    setMapMode: (mode: MapMode): Promise<TimelineChange> => save.setMapMode(mode),
    getTimeline: (): Promise<TimelineData> => save.getTimeline(),
    setTimelineDate: (date: Eu5DateComponents): Promise<TimelineChange> =>
      save.setTimelineDate(date),
    restoreCampaignView: (carry: CarriedView) => save.restoreCampaignView(carry),
    beginTimelapseRecording: (options: {
      framing: TimelapseFraming;
      output: { width: number; height: number };
      colors: DatePlateColors;
      fonts: DatePlateFonts;
    }): Promise<TimelapseFrameLayout> => {
      setRecording(true);
      return mapEngine.beginTimelapseRecording(options);
    },
    recordTimelapseFrame: (date: Eu5DateComponents, repeat = 1): Promise<TimelapseFrameTiming> => {
      return mapEngine.recordTimelapseFrame(date, repeat);
    },
    finishTimelapseRecording: (): Promise<TimelapseFile> => {
      return mapEngine.finishTimelapseRecording();
    },
    endTimelapseRecording: (): Promise<void> => {
      setRecording(false);
      return mapEngine.endTimelapseRecording();
    },
    generateWorldScreenshot: async (fullResolution: boolean): Promise<Blob> => {
      const image = await save.drawScreenshotCaption(fullResolution);
      const scale = fullResolution ? 1 : 0.5;
      const caption = transfer({ image, margin: 200 * scale }, [image]);
      return await mapEngine.generateWorldScreenshot(scale, caption);
    },
    onHoverDisplayUpdate: (callback: (data: DisplayData) => void) => {
      hoverDisplayCallback = callback;
    },

    onSelectionUpdate: (callback: SelectionListener) => {
      selectionCallback = callback;
    },

    jumpToLocation: (locationIdx: number, insets: WasmViewportInsets) =>
      map.jumpTo(() => save.getLocationColorId(locationIdx), insets),
    frameSubject: (insets: WasmViewportInsets) =>
      map.frame(() => save.getSubjectLandGroups(), insets),
  };
}
