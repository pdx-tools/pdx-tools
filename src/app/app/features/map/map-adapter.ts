import { proxy, transfer, wrap } from "comlink";
import type { Remote } from "comlink";
import type { MapTheme } from "@/components/atlas/colorScheme";
import { getLogLevel } from "@/lib/isDeveloper";
import type { LogLevel } from "@/lib/isDeveloper";
import { download } from "@/lib/download";
import { trackWorker } from "@/lib/sentryWorker";
import type { LandGroups, WasmCameraView, WasmViewportInsets } from "@/wasm/wasm_pdx_map";
import type { MapViewport } from "@pdx.tools/timelapse";
import type { BoxSelectOverlayRect } from "./boxSelect";
import type * as MapWorkerModuleDefinition from "./map-module";
import type { CanvasPoint, CursorHint } from "./map-module";

export type MapWorker = Remote<typeof MapWorkerModuleDefinition>;
export type MapEngine = Awaited<ReturnType<MapWorker["createMapEngine"]>>;

/** Start the map's worker, joined to that of the game, which paints it. */
export function startMapWorker(game: {
  initialize: (port: MessagePort, level: LogLevel) => Promise<void>;
}) {
  const raw = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  trackWorker(raw);
  const map = wrap<MapWorker>(raw);

  const logLevel = getLogLevel();
  const channel = new MessageChannel();
  void map.initialize(transfer(channel.port1, [channel.port1]), logLevel);
  void game.initialize(transfer(channel.port2, [channel.port2]), logLevel);
  return { raw, map };
}

export async function fetchBundle(url: string): Promise<Uint8Array> {
  const blob = await download(url);
  return new Uint8Array(await blob.arrayBuffer());
}

/** After release, send each call to `released` instead of the worker. */
export function guardRelease<T extends object>(
  remote: T,
  isReleased: () => boolean,
  released: () => Promise<void>,
): T {
  return new Proxy(remote, {
    // Keep "then" so that the proxy does not look like a promise.
    get: (target, key) => (isReleased() && key !== "then" ? released : Reflect.get(target, key)),
  });
}

/** The map as the page of one save uses it. The map can outlive the save. */
export function mapControls(mapEngine: MapEngine, isReleased: () => boolean) {
  // Some moves of the camera first read the save. They happen in the order asked
  // for, so that a way back is not undone by the jump that it is from.
  let lastMove: Promise<unknown> = Promise.resolve();
  const inOrder = <T>(move: () => Promise<T>): Promise<T> => {
    const moved = lastMove.then(move);
    lastMove = moved.catch(() => {});
    return moved;
  };

  let boxSelectRectCallback: ((rect: BoxSelectOverlayRect | null) => void) | null = null;
  let cursorHintCallback: ((hint: CursorHint) => void) | null = null;
  let viewportCallback: ((viewport: MapViewport) => void) | null = null;
  // Retain initial map state until the UI subscribes.
  let lastCursorHint: CursorHint | null = null;
  let lastViewport: MapViewport | null = null;

  void mapEngine.onBoxSelectRectUpdate(
    proxy((rect: BoxSelectOverlayRect | null) => {
      boxSelectRectCallback?.(rect);
    }),
  );

  void mapEngine.onCursorHintUpdate(
    proxy((hint: CursorHint) => {
      lastCursorHint = hint;
      cursorHintCallback?.(hint);
    }),
  );

  void mapEngine.onViewportChange(
    proxy((viewport: MapViewport) => {
      lastViewport = viewport;
      viewportCallback?.(viewport);
    }),
  );

  return {
    fitWorldRect: (rect: MapViewport["viewport"]) => mapEngine.fitWorldRect(rect),
    setOwnerBorders: (visible: boolean) => {
      void mapEngine.setOwnerBorders(visible);
    },
    setInnerBorders: (visible: boolean) => {
      void mapEngine.setInnerBorders(visible);
    },
    showMapNames: (visible: boolean) => {
      void mapEngine.showNames(visible);
    },
    setMapTheme: (theme: MapTheme) => {
      void mapEngine.setTheme(theme);
    },
    zoomAbout: (x: number, y: number, steps: number) => {
      void mapEngine.zoomAbout(x, y, steps);
    },
    fitMap: () => {
      void mapEngine.fitMap();
    },
    startHoverTracking: () => mapEngine.startHoverTracking(),
    stopHoverTracking: () => mapEngine.stopHoverTracking(),

    onBoxSelectRectUpdate: (callback: (rect: BoxSelectOverlayRect | null) => void) => {
      boxSelectRectCallback = callback;
    },
    onCursorHintUpdate: (callback: (hint: CursorHint) => void) => {
      cursorHintCallback = callback;
      if (lastCursorHint !== null) callback(lastCursorHint);
    },
    onViewportChange: (callback: (viewport: MapViewport) => void) => {
      viewportCallback = callback;
      if (lastViewport !== null) callback(lastViewport);
    },

    mapView: () => inOrder(async () => mapEngine.view()),
    returnToView: (view: WasmCameraView) => inOrder(async () => mapEngine.returnToView(view)),
    /** Go to land that `find` reads from the save. A move on a released save does nothing. */
    jumpTo: (find: () => Promise<number | null>, insets: WasmViewportInsets) =>
      inOrder(async () => {
        if (isReleased()) return;
        const colorId = await find();
        if (colorId != null) await mapEngine.jumpToColorId(colorId, insets);
      }),
    /** Frame land that `find` reads from the save. */
    frame: (find: () => Promise<LandGroups>, insets: WasmViewportInsets) =>
      inOrder(async () => {
        if (isReleased()) return;
        await mapEngine.frameLand(await find(), insets);
      }),
    revealPress: async (at: CanvasPoint, insets: WasmViewportInsets) => {
      if (isReleased()) return;
      await mapEngine.revealPress(at, insets);
    },
  };
}
