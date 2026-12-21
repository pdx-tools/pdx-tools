import { timeAsync, timeSync } from "@/lib/timeit";
import { log } from "@/lib/log";
import type {
  CanvasDisplay,
  Eu5WasmMapRenderer,
  LogLevel,
  OpeningView,
} from "../../../../wasm/wasm_eu5_map";
import { loadMapWasm } from "./map-wasm";
import { proxy, expose } from "comlink";
import { formatInt } from "@/lib/format";
import type { MapName, ScreenshotOverlayData, SelectionOp, TableCell } from "@/wasm/wasm_eu5";
import {
  SharedCanvasInputReader,
  SharedCanvasEventType,
  SharedCanvasEventAction,
  SharedCanvasModifierBits,
  SharedCanvasWheelDeltaMode,
  WebKeyCode,
} from "@/lib/canvas_courier";
import type { SharedCanvasInputConfig, SharedCanvasDecodedEvent } from "@/lib/canvas_courier";
import type { BoxSelectOverlayRect, BoxSelectCommitEvent } from "../../types/box-select";
import { layoutTimelapseFrame } from "@pdx.tools/timelapse";
import type {
  DatePlateColors,
  DatePlateFonts,
  MapViewport,
  TimelapseEncoder,
  TimelapseFile,
  TimelapseFraming,
  TimelapseFrameLayout,
  TimelapseFrameTiming,
} from "@pdx.tools/timelapse";
import type { Eu5DateComponents } from "@/wasm/wasm_eu5";
import { MapNameLayer } from "./nameLayer";
import type { PlacedNames } from "./nameLayer";

// Reverse lookup: numeric WebKeyCode value → string key code name
const webKeyCodeToString = Object.fromEntries(
  Object.entries(WebKeyCode).map(([name, value]) => [value as number, name]),
) as Record<number, string>;

// One mouse-wheel notch is approximately 120 pixels. The map renderer makes
// a 10% zoom step for each scroll line.
const WHEEL_PIXELS_PER_LINE = 120;

// A trackpad pinch on macOS gives a wheel event with ctrlKey and small
// deltas. Multiply them to make the pinch zoom at a usable speed.
const PINCH_MULTIPLIER = 10;

// Convert a wheel event to scroll lines (positive = zoom in). Use the
// magnitude of the delta, because a trackpad sends many small events.
function wheelScrollLines(
  event: Extract<SharedCanvasDecodedEvent, { type: typeof SharedCanvasEventType.Wheel }>,
) {
  let pixels = event.deltaY;
  if (event.deltaMode === SharedCanvasWheelDeltaMode.Line) {
    pixels *= 40;
  } else if (event.deltaMode === SharedCanvasWheelDeltaMode.Page) {
    pixels *= 800;
  }
  if (event.modifiers & SharedCanvasModifierBits.Ctrl) {
    pixels *= PINCH_MULTIPLIER;
  }
  return -pixels / WHEEL_PIXELS_PER_LINE;
}

const initialized = loadMapWasm();
// A failure is thrown where the Wasm is awaited.
initialized.catch(() => {});

let appResolve: (value: Eu5WasmMapRenderer | PromiseLike<Eu5WasmMapRenderer>) => void;
let appReject: (reason?: any) => void;
let appTask = new Promise<Eu5WasmMapRenderer>((res, rej) => {
  appResolve = res;
  appReject = rej;
});
let hoverEventCallback: ((event: LocationHoverChangeEvent) => void) | null = null;
let clickEventCallback: ((event: LocationClickChangeEvent) => void) | null = null;
let zoomChangeCallback: ((zoom: number) => void) | null = null;
let boxSelectCommitCallback: ((event: BoxSelectCommitEvent) => Promise<void> | void) | null = null;
let boxSelectRectCallback: ((rect: BoxSelectOverlayRect | null) => void) | null = null;
let cursorHintCallback: ((hint: CursorHint) => void) | null = null;
let lastCursorHint: CursorHint | null = null;
let viewportCallback: ((viewport: MapViewport) => void) | null = null;
let lastViewport: MapViewport | null = null;
let newGroupingTable: Uint32Array | null = null;
let newMapData: MapDataSync | null = null;

/** The names on the map, with the land of all of them in one buffer */
export type MapNames = {
  names: MapName[];
  /** The map color ids of the land of each name, in the order of the names */
  locations: Uint16Array;
};

const NO_NAMES: MapNames = { names: [], locations: new Uint16Array() };

/**
 * The last buffers of the loaded save. The map shows them again when the
 * overlay clears.
 */
const live: {
  locations: Uint32Array | null;
  colors?: Uint32Array;
  flags?: Uint32Array;
  groups: Uint32Array | null;
  names: MapNames;
} = { locations: null, groups: null, names: NO_NAMES };

/** The names to show changed: new names came, or an overlay came or went. */
let namesDirty = false;

/** A snapshot that shows over the loaded save, which does not change. */
let overlay: { colors: Uint32Array; flags: Uint32Array; groups: Uint32Array } | null = null;
/** The overlay must go to the GPU at the next sync. */
let overlayDirty = false;
/** The newest presentation token. An older frame or clear has no effect. */
let presentationToken = 0;

/**
 * A recording in progress. The surface is its own, so the film's size and
 * framing never follow the window the player happens to have open, and the
 * map they are watching stays interactive underneath. The encoder sits
 * beside the surface: a frame goes from the GPU into the file without
 * leaving this thread.
 */
type Recording = {
  /** The surface the frames are rendered to, at the band's own size. */
  target: MapExport;
  encoder: TimelapseEncoder;
  /** The world rectangle every frame shows, in world units. */
  rect: { x: number; y: number; width: number; height: number };
  /**
   * The names over the map, or null for a film that began with the names
   * hidden. They are drawn without the GPU, which takes several times as long
   * for outlined letters.
   */
  lettering: OffscreenCanvasRenderingContext2D | null;
  /** The names of the last frame, whose places the next one keeps. */
  placed?: PlacedNames;
};

export type { TimelapseFile, TimelapseFrameTiming };

let recording: Recording | null = null;
let newLocations: Uint32Array | null = null;
let newDimensions: {
  width: number;
  height: number;
  scaleFactor: number;
} | null = null;
let lastCursorPosition: { x: number; y: number } | null = null;
let mouseDownPos: { x: number; y: number } | null = null;
const pressedKeys = new Set<string>();

/**
 * Show a snapshot over the loaded save. Return false, and show nothing, when
 * a newer frame or clear has come first.
 */
async function presentOverlay(frame: OverlayFrame): Promise<boolean> {
  if (frame.token <= presentationToken) return false;
  presentationToken = frame.token;
  overlay = { colors: frame.colors, flags: frame.flags, groups: frame.groups };
  overlayDirty = true;
  // The names are those of the loaded save, so they do not show over a snapshot.
  namesDirty = true;
  // The live buffers are kept, and go to the GPU when the overlay clears.
  newMapData = null;
  newGroupingTable = null;
  return true;
}

/** Show the loaded save again. An older frame cannot show the overlay again. */
async function clearOverlay(token: number) {
  if (token <= presentationToken) return;
  presentationToken = token;
  if (!overlay) return;
  overlay = null;
  overlayDirty = false;
  namesDirty = true;
  newLocations = live.locations;
  newMapData = { colors: live.colors, flags: live.flags };
  newGroupingTable = live.groups;
}

const mapGameEndpoint = () => {
  return {
    /** Replace location data and grouping together on one frame. */
    async syncSave({
      locations,
      groupingTable,
      names,
    }: {
      locations: Uint32Array;
      groupingTable: Uint32Array;
      /** None while the save is still loading its text */
      names?: MapNames;
    }) {
      live.locations = locations;
      live.groups = groupingTable;
      live.colors = undefined;
      live.flags = undefined;
      live.names = names ?? NO_NAMES;
      namesDirty = true;
      newLocations = locations;
      newGroupingTable = overlay ? null : groupingTable;
      newMapData = null;
    },

    async syncGroupingTable(raw: Uint32Array) {
      live.groups = raw;
      if (!overlay) newGroupingTable = raw;
    },

    async syncMapData(data: MapDataSync) {
      live.colors = data.colors ?? live.colors;
      live.flags = data.flags ?? live.flags;
      if (data.names) {
        live.names = data.names;
        namesDirty = true;
      }
      if (overlay) return;
      // A later buffer replaces an earlier pending one of the same kind.
      newMapData = {
        colors: data.colors ?? newMapData?.colors,
        flags: data.flags ?? newMapData?.flags,
      };
    },

    presentOverlay,

    async open_view(view: OpeningView) {
      const app = await appTask;
      timeSync(`Opening map view: ${view.type}`, () => app.open_view(view));
    },

    onLocationHoverUpdate: (callback: (event: LocationHoverChangeEvent) => void) => {
      hoverEventCallback = callback;
    },

    onLocationClickUpdate: (callback: (event: LocationClickChangeEvent) => void) => {
      clickEventCallback = callback;
    },

    onZoomChange: (callback: (rawZoom: number) => void) => {
      zoomChangeCallback = callback;
    },

    onBoxSelectCommit: (callback: (event: BoxSelectCommitEvent) => Promise<void> | void) => {
      boxSelectCommitCallback = callback;
    },

    onCursorHintUpdate: (callback: (hint: CursorHint) => void) => {
      cursorHintCallback = callback;
      if (lastCursorHint !== null) callback(lastCursorHint);
    },
  };
};

export type Eu5MapEndpoint = ReturnType<typeof mapGameEndpoint>;

const emitCursor = (hint: CursorHint) => {
  if (hint === lastCursorHint) return;
  lastCursorHint = hint;
  cursorHintCallback?.(hint);
};

export const createMapEngine = async (
  {
    canvas,
    namesVisible,
    display,
    inputConfig,
  }: {
    canvas: OffscreenCanvas;
    namesVisible: boolean;
    display: CanvasDisplay;
    inputConfig: SharedCanvasInputConfig;
  },
  {
    mapBundle,
    onProgress,
  }: {
    mapBundle: { fetch: () => Promise<Uint8Array> };
    onProgress?: (increment: number, stage: string) => void;
  },
) => {
  let prevDimensions = {
    width: display.width,
    height: display.height,
    scaleFactor: display.scaleFactor,
  };
  const { module: wasm, memory } = await initialized;
  onProgress?.(5, "Preparing canvas");

  const canvasInit = await timeAsync("Canvas Initialization", () =>
    wasm.Eu5CanvasSurface.init(canvas, display),
  );
  onProgress?.(5, "Loading map data");

  const bundle = await mapBundle.fetch();
  onProgress?.(12, "Building map textures");

  try {
    const app = timeSync("Load Map", () => wasm.Eu5WasmMapRenderer.load(canvasInit, bundle));
    log(`EU5 map wasm memory: ${formatInt(memory.buffer.byteLength / 2 ** 20)} MiB`);
    onProgress?.(18, "Rendering map");
    appResolve(app);
  } catch (e) {
    appReject(e);
    throw e;
  }

  const app = await appTask;
  const [worldWidth] = app.world_size();
  const [atlasWidth, atlasHeight] = wasm.Eu5WasmMapRenderer.label_atlas_size();
  const names = new MapNameLayer(display, {
    points: new Uint32Array(app.location_points()),
    worldWidth,
    locationAt: (x, y) => app.location_at(x, y),
    isWater: (id) => app.is_water(id),
    atlas: { width: atlasWidth, height: atlasHeight },
    loadLabel: (x, y, { width, data }) => app.load_label(x, y, width, new Uint8Array(data.buffer)),
    showLabels: (labels) => app.show_labels(labels),
  });
  names.setVisible(namesVisible);

  // Send initial zoom level to game worker
  const initialZoom = app.get_zoom();
  zoomChangeCallback?.(initialZoom);

  let hoverTrackingActive = false;
  let lastKnownLocationId: number | null = null;
  let lastProcessedWorldCoordinates: { x: number; y: number } | null = null;
  let boxDrag: BoxSelectDrag | null = null;
  let boxDragDirty = false;
  // A committed area stays highlighted until the game worker applies it.
  // Only the last commit clears the highlight, because the game worker
  // applies commits in order.
  let latestBoxCommitId = 0;
  let boxHighlightClearDue = false;
  let paused = false;

  const startHoverTracking = () => {
    hoverTrackingActive = true;
  };

  const stopHoverTracking = () => {
    hoverTrackingActive = false;
    lastProcessedWorldCoordinates = null;
    if (lastKnownLocationId !== null) {
      hoverEventCallback?.({ kind: "clear" });
    }
    lastKnownLocationId = null;
  };

  const hasBoxSelectModifier = (modifiers?: number): boolean => {
    if (modifiers !== undefined) {
      return (
        (modifiers & SharedCanvasModifierBits.Shift) !== 0 ||
        (modifiers & SharedCanvasModifierBits.Alt) !== 0 ||
        (modifiers & SharedCanvasModifierBits.Ctrl) !== 0 ||
        (modifiers & SharedCanvasModifierBits.Meta) !== 0
      );
    }
    return (
      pressedKeys.has("MetaLeft") ||
      pressedKeys.has("MetaRight") ||
      pressedKeys.has("ShiftLeft") ||
      pressedKeys.has("ShiftRight") ||
      pressedKeys.has("AltLeft") ||
      pressedKeys.has("AltRight") ||
      pressedKeys.has("ControlLeft") ||
      pressedKeys.has("ControlRight")
    );
  };

  const updateCursorWorldPosition = (canvasX: number, canvasY: number) => {
    if (!hoverTrackingActive) {
      return;
    }

    // Handle clearing cursor position (when mouse leaves canvas)
    if (canvasX < 0 || canvasY < 0) {
      lastCursorPosition = null;
      if (lastKnownLocationId !== null) {
        hoverEventCallback?.({ kind: "clear" });
      }
      lastKnownLocationId = null;
      lastProcessedWorldCoordinates = null;
      return;
    }

    lastCursorPosition = { x: canvasX, y: canvasY };

    const worldPos = app.canvas_to_world();
    const worldCoordinates = { x: worldPos[0], y: worldPos[1] };

    // Zoomed in, a drawn border can run inside a world pixel, so any move
    // can change the location under the cursor
    const hasChanged =
      !lastProcessedWorldCoordinates ||
      worldCoordinates.x !== lastProcessedWorldCoordinates.x ||
      worldCoordinates.y !== lastProcessedWorldCoordinates.y;

    if (!hasChanged) {
      return;
    }

    lastProcessedWorldCoordinates = worldCoordinates;

    try {
      const gpuLoc = app.pick_location();
      let locationId = app.gpu_loc_to_app(gpuLoc);
      if (locationId !== lastKnownLocationId) {
        hoverEventCallback?.({ kind: "update", locationIdx: locationId });
        lastKnownLocationId = locationId || null;
      }
    } catch (error) {
      console.error("Error in CPU hover lookup:", error);
    }
  };

  const normalizeBoxRect = (drag: BoxSelectDrag): BoxSelectOverlayRect => {
    const left = Math.min(drag.start.x, drag.current.x);
    const top = Math.min(drag.start.y, drag.current.y);
    return {
      left,
      top,
      width: Math.abs(drag.current.x - drag.start.x),
      height: Math.abs(drag.current.y - drag.start.y),
      operation: drag.operation,
    };
  };

  const updateBoxSelect = (drag: BoxSelectDrag) => {
    boxSelectRectCallback?.(normalizeBoxRect(drag));
    if (drag.resolution === "location") {
      app.preview_box_highlight_locations(
        drag.start.x,
        drag.start.y,
        drag.current.x,
        drag.current.y,
      );
    } else {
      app.preview_box_highlight(drag.start.x, drag.start.y, drag.current.x, drag.current.y);
    }
  };

  const cancelBoxSelect = () => {
    if (boxDrag === null) {
      return;
    }
    app.clear_box_highlight();
    boxDrag = null;
    boxDragDirty = false;
    boxSelectRectCallback?.(null);
  };

  const clearInput = () => {
    for (const code of pressedKeys) {
      app.on_key_up(code);
    }
    pressedKeys.clear();
    cancelBoxSelect();
    app.on_mouse_button(0, false);
    mouseDownPos = null;
    lastCursorPosition = null;
    lastProcessedWorldCoordinates = null;
    if (lastKnownLocationId !== null) {
      hoverEventCallback?.({ kind: "clear" });
    }
    lastKnownLocationId = null;
    emitCursor("default");
  };

  const processInputEvent = (event: SharedCanvasDecodedEvent) => {
    switch (event.type) {
      case SharedCanvasEventType.Pointer: {
        const { action, x, y, button, modifiers } = event;
        if (action === SharedCanvasEventAction.Move) {
          app.on_cursor_move(x, y);
          lastCursorPosition = { x, y };
          if (boxDrag !== null) {
            boxDrag.current = { x, y };
            boxDragDirty = true;
          } else {
            updateCursorWorldPosition(x, y);
          }
          if (boxDrag !== null) {
            emitCursor("crosshair");
          } else if (mouseDownPos !== null) {
            const dist = Math.hypot(x - mouseDownPos.x, y - mouseDownPos.y);
            if (dist >= 5) emitCursor("move");
          } else {
            emitCursor(hasBoxSelectModifier(modifiers) ? "crosshair" : "default");
          }
        } else if (action === SharedCanvasEventAction.Down) {
          app.on_cursor_move(x, y);
          lastCursorPosition = { x, y };
          const useBoxSelect = button === 0 && hasBoxSelectModifier(modifiers);
          if (useBoxSelect) {
            const isCtrl = (modifiers & SharedCanvasModifierBits.Ctrl) !== 0;
            const isAlt = (modifiers & SharedCanvasModifierBits.Alt) !== 0;
            // Cmd adds, as Shift does, because Cmd-click adds to a selection on macOS.
            const isShift =
              (modifiers & SharedCanvasModifierBits.Shift) !== 0 ||
              (modifiers & SharedCanvasModifierBits.Meta) !== 0;
            const operation: SelectionOp = isAlt
              ? "remove"
              : isCtrl && !isShift
                ? "replace"
                : "add";
            const resolution = isCtrl ? "location" : "entity";
            boxDrag = {
              start: { x, y },
              current: { x, y },
              operation,
              resolution,
            };
            mouseDownPos = null;
            if (lastKnownLocationId !== null) {
              hoverEventCallback?.({ kind: "clear" });
              lastKnownLocationId = null;
            }
            updateBoxSelect(boxDrag);
            emitCursor("crosshair");
          } else {
            if (button === 0) {
              mouseDownPos = { x, y };
            }
            app.on_mouse_button(button >= 0 ? button : 0, true);
          }
        } else if (action === SharedCanvasEventAction.Up) {
          const btn = button >= 0 ? button : 0;
          if (btn === 0 && boxDrag !== null) {
            app.on_cursor_move(x, y);
            lastCursorPosition = { x, y };
            boxDrag.current = { x, y };
            const locationIdxs =
              boxDrag.resolution === "location"
                ? app.commit_box_selection_locations(
                    boxDrag.start.x,
                    boxDrag.start.y,
                    boxDrag.current.x,
                    boxDrag.current.y,
                  )
                : app.commit_box_selection(
                    boxDrag.start.x,
                    boxDrag.start.y,
                    boxDrag.current.x,
                    boxDrag.current.y,
                  );
            // Hover shows again with the new selection, as after a plain click.
            // The hover caches go to the pointer-up position with it.
            let hoverLocationIdx: number | null = null;
            lastProcessedWorldCoordinates = null;
            if (hoverTrackingActive) {
              const [worldX, worldY] = app.canvas_to_world();
              lastProcessedWorldCoordinates = { x: worldX, y: worldY };
              hoverLocationIdx = app.gpu_loc_to_app(app.pick_location()) || null;
            }
            lastKnownLocationId = hoverLocationIdx;
            const commitId = ++latestBoxCommitId;
            void Promise.resolve(
              recording === null
                ? boxSelectCommitCallback?.({
                    locationIdxs,
                    operation: boxDrag.operation,
                    hoverLocationIdx,
                  })
                : undefined,
            ).finally(() => {
              if (commitId !== latestBoxCommitId) return;
              // The selection shows at the next frame. Clear the highlight in
              // the same frame, so that the area does not go blank between them.
              boxHighlightClearDue = true;
            });
            boxDrag = null;
            boxDragDirty = false;
            boxSelectRectCallback?.(null);
          } else if (btn === 0 && mouseDownPos !== null) {
            const dist = Math.hypot(x - mouseDownPos.x, y - mouseDownPos.y);
            // A recording shows the names of the selection, so no click changes it.
            if (dist < 5 && recording === null) {
              if (lastKnownLocationId !== null) {
                clickEventCallback?.({
                  kind: "update",
                  locationIdx: lastKnownLocationId,
                  modifiers,
                });
              } else {
                clickEventCallback?.({ kind: "clear" });
              }
            }
            mouseDownPos = null;
            app.on_mouse_button(btn, false);
          } else {
            app.on_mouse_button(btn, false);
          }
          emitCursor(hasBoxSelectModifier(modifiers) ? "crosshair" : "default");
        } else if (action === SharedCanvasEventAction.Leave) {
          cancelBoxSelect();
          app.on_mouse_button(0, false);
          mouseDownPos = null;
          lastCursorPosition = null;
          updateCursorWorldPosition(-1, -1);
          emitCursor("default");
        }
        break;
      }
      case SharedCanvasEventType.Keyboard: {
        const code = webKeyCodeToString[event.keyCode] ?? "Unknown";
        if (event.action === SharedCanvasEventAction.Down && !event.repeat) {
          pressedKeys.add(code);
          app.on_key_down(code);
        } else if (event.action === SharedCanvasEventAction.Up) {
          pressedKeys.delete(code);
          app.on_key_up(code);
        }
        if (mouseDownPos === null && boxDrag === null && lastCursorPosition !== null) {
          emitCursor(hasBoxSelectModifier() ? "crosshair" : "default");
        }
        break;
      }
      case SharedCanvasEventType.Wheel: {
        app.on_scroll(wheelScrollLines(event));
        zoomChangeCallback?.(app.get_zoom());
        // The point under the cursor stays, but zoomed in, the smoothed
        // outlines around it move.
        if (lastCursorPosition !== null && boxDrag === null) {
          lastProcessedWorldCoordinates = null;
          updateCursorWorldPosition(lastCursorPosition.x, lastCursorPosition.y);
        }
        break;
      }
      case SharedCanvasEventType.FocusChange: {
        if (event.action === SharedCanvasEventAction.Blur) clearInput();
        break;
      }
      case SharedCanvasEventType.Visibility: {
        paused = event.action === SharedCanvasEventAction.Hidden;
        if (paused) clearInput();
        // A canvas can lose its picture while it is hidden.
        else app.request_frame();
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
      default:
        break;
    }
  };

  let hasLocationInformation = false;

  // Location and grouping data arrive from the game worker between frames
  // and reach the GPU here, at the next use: the top of the render loop, or
  // a recorded frame, which cannot wait for the loop.
  const applyPendingSync = () => {
    if (newLocations) {
      hasLocationInformation = true;
      app.sync_location_array(newLocations);
      // The primary colors come first in both buffers.
      names.setColors(newLocations);
      newLocations = null;
      // The location array has colors too, so the overlay goes over it again.
      overlayDirty = overlay !== null;

      // Invalidate hover state when the displayed save changes.
      lastKnownLocationId = null;
      lastProcessedWorldCoordinates = null;
    }
    if (newMapData) {
      if (newMapData.colors) {
        app.sync_color_array(newMapData.colors);
        names.setColors(newMapData.colors);
      }
      if (newMapData.flags) {
        app.sync_flag_array(newMapData.flags);
      }
      newMapData = null;
    }
    if (newGroupingTable) {
      app.sync_grouping_table(newGroupingTable);
      newGroupingTable = null;
    }
    if (boxHighlightClearDue) {
      app.clear_committed_box_highlight();
      boxHighlightClearDue = false;
    }
    if (overlay && overlayDirty) {
      app.sync_color_array(overlay.colors);
      app.sync_flag_array(overlay.flags);
      app.sync_grouping_table(overlay.groups);
      overlayDirty = false;
    }
    if (namesDirty) {
      names.setNames(overlay ? NO_NAMES : live.names);
      namesDirty = false;
    }
  };

  // A failed frame is logged once, not on every frame until it recovers.
  let frameFailing = false;
  const rafRender = async () => {
    try {
      await drawFrame();
      frameFailing = false;
    } catch (error) {
      if (!frameFailing) {
        frameFailing = true;
        console.error("EU5 map frame failed; retrying each frame:", error);
      }
    } finally {
      requestAnimationFrame(rafRender);
    }
  };

  const drawFrame = async () => {
    // Sync location data before draining events so that updateCursorWorldPosition
    // always has valid location arrays available when it calls gpu_loc_to_app.
    applyPendingSync();

    // Drain canvas_courier input events before ticking
    inputReader.drain(processInputEvent);
    if (paused) {
      return;
    }
    if (boxDrag !== null && boxDragDirty) {
      updateBoxSelect(boxDrag);
      boxDragDirty = false;
    }

    if (newDimensions) {
      let diff =
        Math.abs(newDimensions.width - prevDimensions.width) +
        Math.abs(newDimensions.height - prevDimensions.height) +
        Math.abs(newDimensions.scaleFactor - prevDimensions.scaleFactor);

      // A new pixel ratio changes the size in CSS pixels, also when the canvas keeps its size.
      if (diff >= 4 || newDimensions.scaleFactor !== prevDimensions.scaleFactor) {
        prevDimensions = { ...newDimensions };
        app.resize(newDimensions.width, newDimensions.height, newDimensions.scaleFactor);
        names.resize(newDimensions);
      }

      newDimensions = null;
    }

    app.tick();
    if (pressedKeys.size > 0 && lastCursorPosition && boxDrag === null) {
      updateCursorWorldPosition(lastCursorPosition.x, lastCursorPosition.y);
    }
    publishViewport();

    if (lastViewport !== null) names.draw(lastViewport.viewport);

    // A frame is costly on a large canvas or without a GPU, so the map draws
    // only when a change to its view, data or canvas has made one due.
    if (hasLocationInformation && app.frame_due()) {
      app.render();
    }
  };
  // Four integers read off the input state: cheap enough for every frame,
  // and the comparison keeps a resting map silent.
  const publishViewport = () => {
    const [x, y, width, height] = app.viewport_world_rect();
    const prev = lastViewport?.viewport;
    if (prev && prev.x === x && prev.y === y && prev.width === width && prev.height === height) {
      return;
    }
    const [worldWidth, worldHeight] = app.world_size();
    lastViewport = {
      world: { width: worldWidth, height: worldHeight },
      viewport: { x, y, width, height },
    };
    viewportCallback?.(lastViewport);
  };

  /** Release the recording's surface; the encoder is the caller's to settle. */
  const closeRecording = (): Recording | null => {
    const open = recording;
    recording = null;
    if (open !== null) closeExport(open.target);
    return open;
  };

  const openExport = async (width: number, height: number): Promise<MapExport> => {
    const canvas = new OffscreenCanvas(width, height);
    const surface = await wasm.Eu5ExportSurface.init(canvas);
    return { canvas, renderer: app.create_screenshot_renderer(surface) };
  };

  let inputReader = new SharedCanvasInputReader(inputConfig);
  rafRender();

  return proxy({
    get_zoom: () => {
      return app.get_zoom();
    },
    generateWorldScreenshot: async (
      fullResolution: boolean,
      overlayData?: ScreenshotOverlayData,
    ): Promise<Blob> => {
      applyPendingSync();

      // The world renders in strips, so borders continue across the seams
      const shot = app.plan_world_screenshot();
      const target = await openExport(shot.stripWidth, shot.height);
      try {
        const scale = fullResolution ? 1 : 0.5;
        const output = { width: shot.width * scale, height: shot.height * scale };

        const compositeCanvas = new OffscreenCanvas(output.width, output.height);
        const ctx = compositeCanvas.getContext("2d");
        if (!ctx) {
          throw new Error("Failed to get 2D context for composite canvas");
        }

        // Create small overlay canvas if provided (minimal memory footprint ~3MB vs 512MB)
        let overlayInfo: OverlayCanvasInfo | null = null;
        if (overlayData) {
          overlayInfo = createOverlayCanvas(overlayData, fullResolution, output.height);
        }

        for (const strip of shot.strips) {
          target.renderer.render_world_rect(strip.x, 0, shot.stripWidth, shot.height);
          ctx.drawImage(
            target.canvas,
            0,
            0,
            strip.width,
            shot.height,
            strip.x * scale,
            0,
            strip.width * scale,
            output.height,
          );
        }

        // Full resolution has the names of the half, at twice the detail.
        const [width, height] = app.world_size();
        const detail = output.width / (width / 2);
        ctx.setTransform(detail, 0, 0, detail, 0, 0);
        if (names.visible) names.drawImage(ctx, { x: 0, y: 0, width, height }, 0.5);
        ctx.resetTransform();

        // Composite the small overlay canvas on top if provided
        if (overlayInfo) {
          ctx.drawImage(overlayInfo.canvas, overlayInfo.x, overlayInfo.y);
        }

        // Convert composite canvas to PNG blob and return
        return await compositeCanvas.convertToBlob({ type: "image/png" });
      } finally {
        closeExport(target);
      }
    },

    /**
     * Open a recording and report the frame it will produce.
     *
     * The surface is independent of the visible canvas: it has the output's
     * own size and its own view of the world, so the player can keep using
     * the map while the film records, and a small window cannot shrink the
     * result. The encoder is opened with it, so the first frame can be
     * written the moment it is asked for.
     */
    beginTimelapseRecording: async ({
      framing,
      output,
      colors,
      fonts,
    }: {
      framing: TimelapseFraming;
      output: { width: number; height: number };
      colors: DatePlateColors;
      fonts: DatePlateFonts;
    }): Promise<TimelapseFrameLayout> => {
      await closeRecording()?.encoder.abort();

      const [worldWidth, worldHeight] = app.world_size();
      const [viewX, viewY, viewWidth, viewHeight] = app.viewport_world_rect();
      const layout = layoutTimelapseFrame({
        framing,
        viewport: { x: viewX, y: viewY, width: viewWidth, height: viewHeight },
        world: { width: worldWidth, height: worldHeight },
        output,
      });

      const target = await openExport(layout.band.width, layout.band.height);
      // Location borders follow the film's own zoom, as they follow the
      // player's on the live map. The whole world in a 1080p frame is far
      // below the zoom at which they read, and a film of it would carry them
      // as noise on every border; a close view keeps them.
      target.renderer.set_location_borders(
        wasm.location_borders_at_zoom(layout.band.width / layout.rect.width),
      );
      try {
        // Loaded on demand: the muxer is large, and most sessions never record.
        const { TimelapseEncoder } = await import("@pdx.tools/timelapse/encoder");
        const { width, height } = layout.band;
        const lettering = names.visible
          ? new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true })
          : null;
        const encoder = await TimelapseEncoder.create({ layout, output, colors, fonts, log });
        recording = { target, encoder, rect: layout.rect, lettering };
      } catch (e) {
        closeExport(target);
        throw e;
      }
      return layout;
    },

    /**
     * Render and encode one frame of the open recording, for `date`. The
     * film holds the frame for `repeat` frames.
     *
     * Call it once the game worker has answered for that date: its colors
     * are then waiting here, and go to the GPU before the frame is drawn.
     * The frame is rendered now rather than by the render loop, so a
     * recording never waits on the display's refresh, and runs on in a
     * background tab, where the loop stops.
     */
    recordTimelapseFrame: async (
      date: Eu5DateComponents,
      repeat = 1,
    ): Promise<TimelapseFrameTiming> => {
      if (recording === null) {
        throw new Error("No timelapse recording is open");
      }
      const renderStart = performance.now();
      applyPendingSync();
      const film = recording;
      const { rect, target, encoder, lettering } = film;
      app.sync_screenshot_renderer(target.renderer);
      target.renderer.render_world_rect(rect.x, rect.y, rect.width, rect.height);
      if (lettering) {
        const { width, height } = target.canvas;
        lettering.clearRect(0, 0, width, height);
        film.placed = names.drawImage(lettering, rect, width / rect.width, film.placed);
      }
      const renderMs = performance.now() - renderStart;
      const encodeMs = await encoder.addFrame(target.canvas, date, repeat, lettering?.canvas);
      return { renderMs, encodeMs };
    },

    /** Close the recording and write its file. */
    finishTimelapseRecording: async (): Promise<TimelapseFile> => {
      const open = closeRecording();
      if (open === null) {
        throw new Error("No timelapse recording is open");
      }
      const blob = await open.encoder.finish();
      return { blob, extension: open.encoder.extension };
    },

    /** Close the recording without a file. Nothing to do when none is open. */
    endTimelapseRecording: async (): Promise<void> => {
      await closeRecording()?.encoder.abort();
    },

    async execCommands(commands: MapCommand[]) {
      for (const command of commands) {
        switch (command.kind) {
          case "setOwnerBorders": {
            app.set_owner_borders(command.enabled);
            break;
          }
          case "showNames": {
            names.setVisible(command.visible);
            break;
          }
        }
      }
    },

    fitWorldRect: (rect: { x: number; y: number; width: number; height: number }) => {
      app.fit_world_rect(rect.x, rect.y, rect.width, rect.height);
    },

    jumpToColorId: (
      colorId: number,
      insets: { left: number; right: number; top: number; bottom: number },
    ) => {
      return app.jump_to_color_id(colorId, insets);
    },

    onBoxSelectRectUpdate: (callback: (rect: BoxSelectOverlayRect | null) => void) => {
      boxSelectRectCallback = callback;
    },

    onCursorHintUpdate: (callback: (hint: CursorHint) => void) => {
      cursorHintCallback = callback;
      if (lastCursorHint !== null) callback(lastCursorHint);
    },

    /**
     * Where the live map is looking, in world units, sent from the render
     * loop on the frames it changes. The subscriber gets the current view at
     * once, then one message per pan or zoom frame and none while the map
     * rests.
     */
    onViewportChange: (callback: (viewport: MapViewport) => void) => {
      viewportCallback = callback;
      if (lastViewport !== null) callback(lastViewport);
    },

    clearOverlay,

    startHoverTracking: startHoverTracking,

    stopHoverTracking: stopHoverTracking,
  });
};

/** A canvas apart from the page's that draws the map for an export. */
type MapExport = {
  canvas: OffscreenCanvas;
  renderer: ReturnType<Eu5WasmMapRenderer["create_screenshot_renderer"]>;
};

function closeExport({ canvas, renderer }: MapExport) {
  renderer.free();
  // A browser holds only a few WebGL2 contexts at once, and keeps one until it
  // is lost or collected.
  canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
}

export type MapCommand =
  | { kind: "setOwnerBorders"; enabled: boolean }
  | { kind: "showNames"; visible: boolean };

/** A snapshot for the overlay, in the format of the live buffers. */
export type OverlayFrame = {
  token: number;
  colors: Uint32Array;
  flags: Uint32Array;
  groups: Uint32Array;
};

/** The location buffers the game worker sends after a change. */
export type MapDataSync = {
  /** Primary, owner, and secondary colors. */
  colors?: Uint32Array;
  /** Interaction flags. */
  flags?: Uint32Array;
  /** The names on the map, when they changed with the colors. */
  names?: MapNames;
};

type BoxSelectDrag = {
  start: { x: number; y: number };
  current: { x: number; y: number };
  operation: SelectionOp;
  resolution: "entity" | "location";
};

export type LocationLookupResult = {
  locationIdx: number;
  locationId: number;
};

export type LocationHoverChangeEvent =
  | {
      kind: "update";
      locationIdx: number;
    }
  | { kind: "clear" };

export type LocationClickChangeEvent =
  | { kind: "update"; locationIdx: number; modifiers: number }
  | { kind: "clear" };

export type CursorHint = "default" | "move" | "crosshair";

interface OverlayCanvasInfo {
  canvas: OffscreenCanvas;
  x: number;
  y: number;
}

function createOverlayCanvas(
  overlayData: ScreenshotOverlayData,
  fullResolution: boolean,
  compositeHeight: number,
): OverlayCanvasInfo {
  const multiplier = fullResolution ? 2 : 1;
  const baseFontSize = Math.trunc(compositeHeight / 100);
  const padding = 24 * multiplier;
  const headerSpacing = 64 * multiplier;

  // Create a temporary canvas just for measuring text
  const tempCanvas = new OffscreenCanvas(1, 1);
  const tempCtxRaw = tempCanvas.getContext("2d");
  if (!tempCtxRaw) {
    throw new Error("Failed to create temporary canvas context");
  }
  const tempCtx = tempCtxRaw;

  // Fonts
  const headerFont = `700 ${baseFontSize}px ui-sans-serif, system-ui, sans-serif`;
  const bodyFont = `400 ${Math.trunc(baseFontSize * 0.8)}px ui-sans-serif, system-ui, sans-serif`;
  const bodyLineHeight = Math.trunc(baseFontSize * 0.9);

  // Helper function to convert TableCell to display string
  function cellToString(cell: TableCell): string {
    if (cell.type === "text") {
      return cell.value;
    } else if (cell.type === "integer") {
      return formatInt(cell.value);
    } else if (cell.type === "float") {
      return cell.value.value.toFixed(cell.value.decimals);
    }
    return "";
  }

  // Header measurements
  tempCtx.font = headerFont;
  const titleMetrics = tempCtx.measureText(overlayData.title);
  const dateAndPatchText = `${overlayData.saveDate} (${overlayData.patchVersion})`;
  const dateAndPatchMetrics = tempCtx.measureText(dateAndPatchText);
  const headerHeight = titleMetrics.actualBoundingBoxAscent + titleMetrics.actualBoundingBoxDescent;
  const maxHeaderWidth = titleMetrics.width + headerSpacing + dateAndPatchMetrics.width;

  // Table data
  tempCtx.font = bodyFont;
  const { leftTable, rightTable } = overlayData.body;
  const maxRows = overlayData.body.maxRows || 10;
  const leftRows = leftTable.rows.slice(0, maxRows);
  const rightRows = rightTable.rows.slice(0, maxRows);
  const columnSpacing = 40 * multiplier;
  const tableGap = 80 * multiplier;

  // Helper function to calculate column widths
  function calculateColumnWidths(table: any, rows: TableCell[][]): number[] {
    return table.headers.map((header: string, colIndex: number) => {
      let maxWidth = tempCtx.measureText(header).width;
      rows.forEach((row) => {
        const cell = row[colIndex];
        const cellData = cell ? cellToString(cell) : "";
        const cellWidth = tempCtx.measureText(cellData).width;
        maxWidth = Math.max(maxWidth, cellWidth);
      });
      return maxWidth;
    });
  }

  // Calculate table dimensions
  const leftColumnWidths = calculateColumnWidths(leftTable, leftRows);
  const rightColumnWidths = calculateColumnWidths(rightTable, rightRows);

  const leftTableWidth =
    leftColumnWidths.reduce((sum, width) => sum + width, 0) +
    (leftColumnWidths.length - 1) * columnSpacing;
  const rightTableWidth =
    rightColumnWidths.reduce((sum, width) => sum + width, 0) +
    (rightColumnWidths.length - 1) * columnSpacing;

  // Adjust for table titles
  const adjustedLeftTableWidth = leftTable.title
    ? Math.max(leftTableWidth, tempCtx.measureText(leftTable.title).width)
    : leftTableWidth;
  const adjustedRightTableWidth = rightTable.title
    ? Math.max(rightTableWidth, tempCtx.measureText(rightTable.title).width)
    : rightTableWidth;

  const totalTableWidth = adjustedLeftTableWidth + tableGap + adjustedRightTableWidth;

  // Layout calculations
  const titleRowHeight = leftTable.title || rightTable.title ? bodyLineHeight : 0;
  const totalBodyHeight = titleRowHeight + bodyLineHeight + leftRows.length * bodyLineHeight;
  const backdropWidth = Math.max(maxHeaderWidth, totalTableWidth) + padding * 2;
  const backdropHeight = headerHeight + totalBodyHeight + padding * 4;

  // Create overlay canvas sized exactly to fit the infographic
  const overlayCanvas = new OffscreenCanvas(Math.ceil(backdropWidth), Math.ceil(backdropHeight));
  const ctxRaw = overlayCanvas.getContext("2d");
  if (!ctxRaw) {
    throw new Error("Failed to create overlay canvas context");
  }
  const ctx = ctxRaw;

  // Draw backdrop
  ctx.fillStyle = "#20272c";
  ctx.beginPath();
  ctx.roundRect(0, 0, backdropWidth, backdropHeight, 20 * multiplier);
  ctx.fill();

  // Draw content
  ctx.fillStyle = "#ffffff";
  let currentY = padding;

  // Header
  ctx.font = headerFont;
  currentY += headerHeight;
  ctx.fillText(overlayData.title, padding, currentY);
  const rightAlignX = backdropWidth - padding - dateAndPatchMetrics.width;
  ctx.fillText(dateAndPatchText, rightAlignX, currentY);

  // Tables
  ctx.font = bodyFont;
  currentY += padding;

  const leftTableX = padding;
  const rightTableX = leftTableX + adjustedLeftTableWidth + tableGap;

  // Helper function to render a table
  function renderTable(table: any, rows: TableCell[][], columnWidths: number[], startX: number) {
    let y = currentY;

    // Table title
    if (table.title) {
      y += bodyLineHeight;
      ctx.fillText(table.title, startX, y);
    }

    // Headers
    y += bodyLineHeight;
    let x = startX;
    table.headers.forEach((header: string, colIndex: number) => {
      ctx.fillText(header, x, y);
      x += columnWidths[colIndex] + columnSpacing;
    });

    // Data rows
    rows.forEach((row: TableCell[]) => {
      y += bodyLineHeight;
      x = startX;
      row.forEach((cell: TableCell, colIndex: number) => {
        const cellData = cellToString(cell);
        // Right-align numeric columns (except first column)
        if (colIndex > 0 && (cell.type === "integer" || cell.type === "float")) {
          const textWidth = ctx.measureText(cellData).width;
          ctx.fillText(cellData, x + columnWidths[colIndex] - textWidth, y);
        } else {
          ctx.fillText(cellData, x, y);
        }
        x += columnWidths[colIndex] + columnSpacing;
      });
    });
  }

  // Render both tables
  renderTable(leftTable, leftRows, leftColumnWidths, leftTableX);
  renderTable(rightTable, rightRows, rightColumnWidths, rightTableX);

  // Calculate position where overlay should be placed on composite canvas
  const overlayX = 100 * multiplier;
  const overlayY = compositeHeight - backdropHeight - 100 * multiplier;

  return {
    canvas: overlayCanvas,
    x: overlayX,
    y: overlayY,
  };
}

export async function initialize(port: MessagePort, level: LogLevel) {
  const endpoint = mapGameEndpoint();
  expose(endpoint, port);

  const { module } = await initialized;
  timeSync("Setup EU5 Map Wasm", () => module.setup_eu5_map_wasm(level));
}
