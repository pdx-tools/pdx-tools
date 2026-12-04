import { fetchOk } from "@/lib/fetch";
import { drawsEveryMapFrame } from "@/lib/compatibility";
import { getErrorMessage } from "@/lib/getErrorMessage";
import { timeAsync, timeSync } from "@/lib/timeit";
import {
  SharedCanvasInputReader,
  SharedCanvasEventType,
  SharedCanvasEventAction,
  WebKeyCode,
} from "@/lib/canvas_courier";
import type { SharedCanvasInputConfig, SharedCanvasDecodedEvent } from "@/lib/canvas_courier";

const webKeyCodeToString = Object.fromEntries(
  Object.entries(WebKeyCode).map(([name, value]) => [value as number, name]),
) as Record<number, string>;

/** A pointer that moves less than this many pixels between press and release is a click. */
const CLICK_DISTANCE = 5;

/** The ProvinceMapRenderer of the wasm-province-map crate, as each game's map module exports it */
export interface ProvinceMapRenderer {
  province_under_cursor(): number;
  on_cursor_move(x: number, y: number): void;
  on_mouse_button(button: number, pressed: boolean): void;
  on_scroll(scroll_lines: number): void;
  on_key_down(code: string): void;
  on_key_up(code: string): void;
  tick(): void;
  resize(width: number, height: number, scale_factor: number): void;
  sync_location_array(data: Uint32Array): void;
  sync_flag_array(flags: Uint32Array): void;
  frame_due(): boolean;
  request_frame(): void;
  render(): void;
  center_on_province(province_id: number): void;
  queued_work(): { wait(): Promise<void> };
}

export type ProvinceMapDisplay = { width: number; height: number; scaleFactor: number };

/** What a game's map module gives: its wasm module and how it reads its map bundle */
export type ProvinceMapBindings<Surface, LogLevel> = {
  /** The game in timing labels and logs, such as "HOI4" */
  game: string;
  loadWasm: (logLevel: LogLevel) => Promise<void>;
  initSurface: (canvas: OffscreenCanvas, display: ProvinceMapDisplay) => Promise<Surface>;
  createRenderer: (surface: Surface, mapBundle: Uint8Array) => ProvinceMapRenderer;
};

export type ProvinceMapCallbacks = {
  /** The province under the cursor changed. Zero when the cursor is off the map. */
  onHover: (provinceId: number) => void;
  /** The player clicked a province. Zero when the click was not on a province. */
  onClick: (provinceId: number) => void;
  /** The map cannot show the save data. The map does not render after this. */
  onError: (message: string) => void;
};

export type ProvinceMapInit<LogLevel> = {
  canvas: OffscreenCanvas;
  display: ProvinceMapDisplay;
  inputConfig: SharedCanvasInputConfig;
  mapUrl: string;
  logLevel: LogLevel;
};

/**
 * The functions of a map worker that renders the provinces of a save on an
 * interactive map. A worker has one map.
 */
export function createProvinceMapModule<Surface, LogLevel>(
  bindings: ProvinceMapBindings<Surface, LogLevel>,
) {
  const { game } = bindings;
  let callbacks: ProvinceMapCallbacks | null = null;
  let hasLocations = false;
  let failed = false;
  let pendingLocations: Uint32Array | null = null;
  let pendingFlags: Uint32Array | null = null;
  let pendingCenter: number | null = null;

  /**
   * Give the map the data that arrived since the last frame. A location
   * sync that the map rejects stops the map.
   */
  const applyPendingSync = (map: ProvinceMapRenderer) => {
    if (pendingLocations !== null) {
      const locations = pendingLocations;
      pendingLocations = null;
      try {
        map.sync_location_array(locations);
      } catch (error) {
        failed = true;
        callbacks?.onError(getErrorMessage(error));
        return;
      }
      hasLocations = true;
    }
    // Data that the map rejects is dropped, so that it does not fail
    // every frame.
    if (pendingFlags !== null && hasLocations) {
      const flags = pendingFlags;
      pendingFlags = null;
      map.sync_flag_array(flags);
    }
    if (pendingCenter !== null && hasLocations) {
      const provinceId = pendingCenter;
      pendingCenter = null;
      map.center_on_province(provinceId);
    }
  };

  /**
   * Create the map renderer on the canvas and start the render loop.
   *
   * Rejects when the browser cannot render the map (eg: no WebGPU adapter),
   * so that the caller can continue without the map.
   */
  async function createMap(
    { canvas, display, inputConfig, mapUrl, logLevel }: ProvinceMapInit<LogLevel>,
    mapCallbacks: ProvinceMapCallbacks,
  ) {
    const [, mapData] = await Promise.all([
      timeAsync(`Load ${game} map wasm module`, () => bindings.loadWasm(logLevel)),
      timeAsync(`Fetch ${game} map bundle`, async () => {
        const response = await fetchOk(mapUrl);
        return new Uint8Array(await response.arrayBuffer());
      }),
    ]);

    const surface = await timeAsync(`${game} canvas initialization`, () =>
      bindings.initSurface(canvas, display),
    );
    const map = timeSync(`Create ${game} renderer`, () =>
      bindings.createRenderer(surface, mapData),
    );
    callbacks = mapCallbacks;
    startRenderLoop(map, display, inputConfig, mapCallbacks);
  }

  /** Replace the colors and flags of all provinces */
  function syncLocations(data: Uint32Array) {
    pendingLocations = data;
    pendingFlags = null;
  }

  /** Replace the flags of all provinces (eg: to highlight a country) */
  function syncFlags(data: Uint32Array) {
    pendingFlags = data;
  }

  /** Center the view on a province after the next location sync */
  function centerOnProvince(provinceId: number) {
    pendingCenter = provinceId;
  }

  function startRenderLoop(
    map: ProvinceMapRenderer,
    display: ProvinceMapDisplay,
    inputConfig: SharedCanvasInputConfig,
    mapCallbacks: ProvinceMapCallbacks,
  ) {
    const inputReader = new SharedCanvasInputReader(inputConfig);
    const drawsEveryFrame = drawsEveryMapFrame();
    let dimensions = { ...display };
    let newDimensions: typeof dimensions | null = null;
    let paused = false;
    let hoveredProvince = 0;
    let cursorOnMap = false;
    let pointerDown: { x: number; y: number } | null = null;
    const pressedKeys = new Set<string>();

    const updateHover = () => {
      const provinceId = cursorOnMap && hasLocations ? map.province_under_cursor() : 0;
      if (provinceId !== hoveredProvince) {
        hoveredProvince = provinceId;
        mapCallbacks.onHover(provinceId);
      }
    };

    const releaseKeys = () => {
      for (const code of pressedKeys) {
        map.on_key_up(code);
      }
      pressedKeys.clear();
    };

    const processInputEvent = (event: SharedCanvasDecodedEvent) => {
      switch (event.type) {
        case SharedCanvasEventType.Pointer: {
          const { action, x, y, button } = event;
          const btn = button >= 0 ? button : 0;
          if (action === SharedCanvasEventAction.Move) {
            cursorOnMap = true;
            map.on_cursor_move(x, y);
            if (pointerDown === null) {
              updateHover();
            }
          } else if (action === SharedCanvasEventAction.Down) {
            cursorOnMap = true;
            map.on_cursor_move(x, y);
            if (btn === 0) {
              pointerDown = { x, y };
            }
            map.on_mouse_button(btn, true);
          } else if (action === SharedCanvasEventAction.Up) {
            if (btn === 0 && pointerDown !== null) {
              const distance = Math.hypot(x - pointerDown.x, y - pointerDown.y);
              if (distance < CLICK_DISTANCE) {
                mapCallbacks.onClick(hasLocations ? map.province_under_cursor() : 0);
              }
              pointerDown = null;
            }
            map.on_mouse_button(btn, false);
            updateHover();
          } else if (action === SharedCanvasEventAction.Leave) {
            map.on_mouse_button(0, false);
            pointerDown = null;
            cursorOnMap = false;
            updateHover();
          }
          break;
        }
        case SharedCanvasEventType.Keyboard: {
          const code = webKeyCodeToString[event.keyCode] ?? "Unknown";
          if (event.action === SharedCanvasEventAction.Down && !event.repeat) {
            pressedKeys.add(code);
            map.on_key_down(code);
          } else if (event.action === SharedCanvasEventAction.Up) {
            pressedKeys.delete(code);
            map.on_key_up(code);
          }
          break;
        }
        case SharedCanvasEventType.Wheel: {
          // A sideways scroll has no vertical part, so it does not zoom.
          if (event.deltaY === 0) {
            break;
          }
          map.on_scroll(event.deltaY < 0 ? 1 : -1);
          updateHover();
          break;
        }
        case SharedCanvasEventType.Resize: {
          newDimensions = {
            width: event.width,
            height: event.height,
            scaleFactor: event.scaleFactor,
          };
          break;
        }
        case SharedCanvasEventType.FocusChange: {
          // The canvas gets no key up for a key that is released after the
          // canvas loses focus. Release all keys so that the map stops panning.
          if (event.action === SharedCanvasEventAction.Blur) {
            releaseKeys();
          }
          break;
        }
        case SharedCanvasEventType.Visibility: {
          // The canvas is hidden when the tab is hidden or the page removes it.
          paused = event.action === SharedCanvasEventAction.Hidden;
          if (paused) {
            releaseKeys();
          } else {
            // A canvas can lose its picture while it is hidden.
            map.request_frame();
          }
          break;
        }
        default:
          break;
      }
    };

    const drawFrame = async () => {
      inputReader.drain(processInputEvent);
      if (paused) {
        return;
      }

      if (newDimensions !== null) {
        const diff =
          Math.abs(newDimensions.width - dimensions.width) +
          Math.abs(newDimensions.height - dimensions.height) +
          Math.abs(newDimensions.scaleFactor - dimensions.scaleFactor);
        if (diff >= 4) {
          dimensions = newDimensions;
          await map.queued_work().wait();
          map.resize(dimensions.width, dimensions.height, dimensions.scaleFactor);
        }
        newDimensions = null;
      }

      map.tick();
      if (pressedKeys.size > 0) {
        updateHover();
      }

      // A frame is costly on a large canvas, so the map draws only when a
      // change to its view, data or canvas has made one due.
      if (hasLocations && (drawsEveryFrame || map.frame_due())) {
        map.render();
      }
    };

    // A failed frame is logged once, not on every frame until it recovers.
    let frameFailing = false;
    const frame = async () => {
      try {
        applyPendingSync(map);
        if (failed) {
          return;
        }
        await drawFrame();
        frameFailing = false;
      } catch (error) {
        if (!frameFailing) {
          frameFailing = true;
          console.error(`${game} map frame failed; retrying each frame:`, error);
        }
      }
      requestAnimationFrame(frame);
    };

    requestAnimationFrame(frame);
  }

  return {
    createMap,
    syncLocations,
    syncFlags,
    centerOnProvince,
  };
}
