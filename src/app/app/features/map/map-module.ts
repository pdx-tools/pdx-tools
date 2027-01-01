import type { MapTheme } from "@/components/atlas/colorScheme";
import { timeAsync, timeSync } from "@/lib/timeit";
import { log } from "@/lib/log";
import type {
  BorderLineStyle,
  CanvasDisplay,
  LandGroups,
  LogLevel,
  PdxMapRenderer,
  WasmCameraView,
  WasmViewportInsets,
} from "@/wasm/wasm_pdx_map";
import { loadMapWasm } from "./map-wasm";
import { proxy, expose } from "comlink";
import { formatInt } from "@/lib/format";
import {
  SharedCanvasInputReader,
  SharedCanvasEventType,
  SharedCanvasEventAction,
  SharedCanvasModifierBits,
  SharedCanvasPointerKind,
  SharedCanvasWheelDeltaMode,
  WebKeyCode,
} from "@/lib/canvas_courier";
import type { SharedCanvasInputConfig, SharedCanvasDecodedEvent } from "@/lib/canvas_courier";
import type { BoxSelectOverlayRect, BoxSelectCommitEvent, SelectionOp } from "./boxSelect";
import { layoutTimelapseFrame } from "@pdx.tools/timelapse";
import type {
  DateComponents,
  DatePlateColors,
  DatePlateFonts,
  MapViewport,
  TimelapseEncoder,
  TimelapseFile,
  TimelapseFraming,
  TimelapseFrameLayout,
  TimelapseFrameTiming,
} from "@pdx.tools/timelapse";
import { MapNameLayer } from "./nameLayer";
import type { PlacedNames } from "./nameLayer";
import { TouchGestures } from "./touchGestures";
import type { TouchGesture } from "./touchGestures";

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

let appResolve: (value: PdxMapRenderer | PromiseLike<PdxMapRenderer>) => void;
let appReject: (reason?: any) => void;
let appTask = new Promise<PdxMapRenderer>((res, rej) => {
  appResolve = res;
  appReject = rej;
});
/** The game describes its world once, before the map loads. */
let worldResolve: (world: MapWorldSettings) => void;
const worldTask = new Promise<MapWorldSettings>((res) => {
  worldResolve = res;
});
let hoverEventCallback: ((event: LocationHoverChangeEvent) => void) | null = null;
let clickEventCallback: ((event: LocationClickChangeEvent, at: CanvasPoint) => void) | null = null;
let boxSelectCommitCallback: ((event: BoxSelectCommitEvent) => Promise<void> | void) | null = null;
let boxSelectRectCallback: ((rect: BoxSelectOverlayRect | null) => void) | null = null;
let cursorHintCallback: ((hint: CursorHint) => void) | null = null;
let lastCursorHint: CursorHint | null = null;
let viewportCallback: ((viewport: MapViewport) => void) | null = null;
let lastViewport: MapViewport | null = null;
let newGroupingTable: Uint32Array | null = null;
let newMapData: MapDataSync | null = null;

/** What the map needs to know of a game to draw it */
export type MapWorldSettings = {
  /** The size of both hemispheres together */
  width: number;
  height: number;
  /** Whether the game sends `BorderLines`, which take longer to load */
  borderLines?: boolean;
  /** False where the reader picks one thing at a time: a drag then always moves the map. */
  boxSelect?: boolean;
};

/** Lines where two sides that face each other meet, such as the front of a war */
export type BorderLines = {
  /** The side of each location by map color id, and 0 for one without, such as sea */
  sides: Uint16Array;
  /** The two sides of each pair that faces each other, one pair after another */
  facing: Uint16Array;
  style: BorderLineStyle;
};

/** A name on the map */
export type MapName = {
  text: string;
  /** The number of the name's locations in `MapNames.locations` */
  locationCount: number;
  /**
   * The number of the first of those that are one piece of land, whose shape
   * the name follows. The rest is land across a strait.
   */
  pieceCount: number;
  /** For land that is not what the map is about: small letters */
  isQuiet?: boolean;
  /**
   * A dot on the first location and the name over it, in one size at every
   * zoom. It comes first, so that the other names keep clear of it.
   */
  isPlace?: boolean;
};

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
  lines?: BorderLines;
} = { locations: null, groups: null, names: NO_NAMES };

/** The names to show changed: new names came, or an overlay came or went. */
let namesDirty = false;

/** A snapshot that shows over the loaded save, which does not change. */
let overlay: { colors: Uint32Array; flags: Uint32Array; groups: Uint32Array } | null = null;
/** The overlay must go to the GPU at the next sync. */
let overlayDirty = false;
/** The lines on the map */
let shownLines: BorderLines | undefined;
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
    async describeWorld(world: MapWorldSettings) {
      worldResolve(world);
    },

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
      live.lines = undefined;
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
      live.lines = data.lines ?? live.lines;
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

    /** Open the map on a location, or on the whole world without one. */
    async openView(colorId?: number) {
      const app = await appTask;
      app.open_view(colorId);
    },

    onLocationHoverUpdate: (callback: (event: LocationHoverChangeEvent) => void) => {
      hoverEventCallback = callback;
    },

    onLocationClickUpdate: (
      callback: (event: LocationClickChangeEvent, at: CanvasPoint) => void,
    ) => {
      clickEventCallback = callback;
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

export type MapEndpoint = ReturnType<typeof mapGameEndpoint>;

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
    theme,
  }: {
    canvas: OffscreenCanvas;
    namesVisible: boolean;
    display: CanvasDisplay;
    inputConfig: SharedCanvasInputConfig;
    /** The page's colors, so the first frame is on the right ground. */
    theme: MapTheme;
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
    wasm.PdxCanvasSurface.init(canvas, display),
  );
  onProgress?.(5, "Loading map data");

  const [bundle, settings] = await Promise.all([mapBundle.fetch(), worldTask]);
  onProgress?.(12, "Building map textures");

  try {
    const app = timeSync("Load Map", () => {
      const world = wasm.PdxMapWorld.from_bundle(bundle, settings.width, settings.height);
      if (settings.borderLines) world.index_borders();
      return wasm.PdxMapRenderer.create(canvasInit, world);
    });
    app.set_theme(theme);
    log(`Map wasm memory: ${formatInt(memory.buffer.byteLength / 2 ** 20)} MiB`);
    onProgress?.(18, "Rendering map");
    appResolve(app);
  } catch (e) {
    appReject(e);
    throw e;
  }

  const app = await appTask;
  const [worldWidth] = app.world_size();
  const [atlasWidth, atlasHeight] = wasm.PdxMapRenderer.label_atlas_size();
  const names = new MapNameLayer(display, {
    points: app.location_points(),
    worldWidth,
    locationAt: (x, y) => app.location_at(x, y),
    isWater: (id) => app.is_water(id),
    atlas: { width: atlasWidth, height: atlasHeight },
    loadLabel: (x, y, { width, data }) => app.load_label(x, y, width, new Uint8Array(data.buffer)),
    showLabels: (labels) => app.show_labels(labels),
  });
  names.setVisible(namesVisible);

  let hoverTrackingActive = false;
  let lastKnownLocationId: number | null = null;
  let lastHoverPoint: { x: number; y: number; zoom: number } | null = null;
  let boxDrag: BoxSelectDrag | null = null;
  let boxDragDirty = false;
  // A committed area stays highlighted until the game worker applies it.
  // Only the last commit clears the highlight, because the game worker
  // applies commits in order.
  let latestBoxCommitId = 0;
  let boxHighlightClearDue = false;
  let paused = false;
  const touches = new TouchGestures();

  const startHoverTracking = () => {
    hoverTrackingActive = true;
  };

  const clearHover = () => {
    lastHoverPoint = null;
    if (lastKnownLocationId !== null) {
      hoverEventCallback?.({ kind: "clear" });
    }
    lastKnownLocationId = null;
  };

  const stopHoverTracking = () => {
    hoverTrackingActive = false;
    clearHover();
  };

  /** The cursor's place in the world, and the zoom it is seen at. */
  const hoverPoint = () => {
    const [x, y] = app.canvas_to_world();
    return { x, y, zoom: app.get_zoom() };
  };

  const hasBoxSelectModifier = (modifiers?: number): boolean => {
    if (settings.boxSelect === false) return false;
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

  /** Resolve the location under the cursor again once the cursor or the camera has moved. */
  const updateHover = () => {
    if (!hoverTrackingActive || lastCursorPosition === null) return;

    // Zoomed in, a drawn border can run inside a world pixel, so any move
    // can change the location under the cursor. A zoom about the cursor
    // moves the smoothed outlines around it.
    const at = hoverPoint();
    if (
      lastHoverPoint !== null &&
      at.x === lastHoverPoint.x &&
      at.y === lastHoverPoint.y &&
      at.zoom === lastHoverPoint.zoom
    ) {
      return;
    }
    lastHoverPoint = at;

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

  /** The pointer is not on the map any more, or its release would not come. */
  const releasePointer = () => {
    cancelBoxSelect();
    app.on_mouse_button(0, false);
    mouseDownPos = null;
    lastCursorPosition = null;
    clearHover();
    emitCursor("default");
  };

  const clearInput = () => {
    for (const code of pressedKeys) {
      app.on_key_up(code);
    }
    pressedKeys.clear();
    touches.clear();
    releasePointer();
  };

  const applyTouch = (gesture: TouchGesture | null, modifiers: number) => {
    if (gesture === null) return;
    const { x, y } = gesture.at;
    switch (gesture.kind) {
      case "grab":
        app.on_touch_grab(x, y);
        break;
      case "move":
        app.on_touch_move(x, y, gesture.scale);
        break;
      case "tap":
      case "hold": {
        app.on_cursor_move(x, y);
        const locationIdx = app.gpu_loc_to_app(app.pick_location());
        if (gesture.kind === "hold") {
          if (locationIdx) clickEventCallback?.({ kind: "hold", locationIdx }, gesture.at);
        } else if (locationIdx) {
          clickEventCallback?.({ kind: "update", locationIdx, modifiers }, gesture.at);
        } else {
          clickEventCallback?.({ kind: "clear" }, gesture.at);
        }
        break;
      }
    }
  };

  const processInputEvent = (event: SharedCanvasDecodedEvent) => {
    switch (event.type) {
      case SharedCanvasEventType.Pointer: {
        const { action, x, y, button, modifiers } = event;
        if (event.pointerKind === SharedCanvasPointerKind.Touch) {
          // Fingers show no hover, and take the map from a mouse or a pen.
          if (action === SharedCanvasEventAction.Down) releasePointer();
          applyTouch(touches.handle(event), modifiers);
          break;
        }
        if (action === SharedCanvasEventAction.Move) {
          app.on_cursor_move(x, y);
          lastCursorPosition = { x, y };
          if (boxDrag !== null) {
            boxDrag.current = { x, y };
            boxDragDirty = true;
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
            clearHover();
            updateBoxSelect(boxDrag);
            emitCursor("crosshair");
          } else {
            // A pen that cannot hover presses without a move before it.
            updateHover();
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
            if (hoverTrackingActive) {
              lastHoverPoint = hoverPoint();
              hoverLocationIdx = app.gpu_loc_to_app(app.pick_location()) || null;
            }
            lastKnownLocationId = hoverLocationIdx;
            const commitId = ++latestBoxCommitId;
            void Promise.resolve(
              boxSelectCommitCallback?.({
                locationIdxs,
                operation: boxDrag.operation,
                hoverLocationIdx,
              }),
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
            if (dist < 5) {
              const at = { x, y };
              if (lastKnownLocationId !== null) {
                clickEventCallback?.(
                  { kind: "update", locationIdx: lastKnownLocationId, modifiers },
                  at,
                );
              } else {
                clickEventCallback?.({ kind: "clear" }, at);
              }
            }
            mouseDownPos = null;
            app.on_mouse_button(btn, false);
          } else {
            app.on_mouse_button(btn, false);
          }
          emitCursor(hasBoxSelectModifier(modifiers) ? "crosshair" : "default");
        } else if (action === SharedCanvasEventAction.Leave) {
          releasePointer();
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
      lastHoverPoint = null;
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
    const lines = overlay ? undefined : live.lines;
    if (lines !== shownLines) {
      app.show_border_lines(
        lines?.sides ?? new Uint16Array(),
        lines?.facing ?? new Uint16Array(),
        (lines ?? shownLines)!.style,
      );
      shownLines = lines;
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
        console.error("Map frame failed; retrying each frame:", error);
      }
    } finally {
      requestAnimationFrame(rafRender);
    }
  };

  const drawFrame = async () => {
    // Sync location data before draining events so that updateHover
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
    if (boxDrag === null) updateHover();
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
    const surface = await wasm.PdxExportSurface.init(canvas);
    return { canvas, renderer: app.create_screenshot_renderer(surface) };
  };

  let inputReader = new SharedCanvasInputReader(inputConfig);
  rafRender();

  return proxy({
    generateWorldScreenshot: async (
      fullResolution: boolean,
      /** A picture that the game draws for the bottom left corner */
      caption?: ImageBitmap,
    ): Promise<Blob> => {
      applyPendingSync();

      // The world renders in strips, so borders continue across the seams
      const shot = app.plan_world_screenshot();
      const target = await openExport(shot.stripWidth, shot.height);
      // The picture is at zoom 1, wherever the camera is.
      target.renderer.set_location_borders(app.location_borders_at_zoom(1));
      try {
        const scale = fullResolution ? 1 : 0.5;
        const output = { width: shot.width * scale, height: shot.height * scale };

        const compositeCanvas = new OffscreenCanvas(output.width, output.height);
        const ctx = compositeCanvas.getContext("2d");
        if (!ctx) {
          throw new Error("Failed to get 2D context for composite canvas");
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

        if (caption) {
          const margin = 200 * scale;
          ctx.drawImage(caption, margin, output.height - caption.height - margin);
          caption.close();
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
        app.location_borders_at_zoom(layout.band.width / layout.rect.width),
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
      date: DateComponents,
      repeat = 1,
    ): Promise<TimelapseFrameTiming> => {
      if (recording === null) {
        throw new Error("No timelapse recording is open");
      }
      const renderStart = performance.now();
      applyPendingSync();
      const { rect, target, encoder, lettering } = recording;
      app.sync_screenshot_renderer(target.renderer);
      target.renderer.render_world_rect(rect.x, rect.y, rect.width, rect.height);
      if (lettering) {
        const { width, height } = target.canvas;
        lettering.clearRect(0, 0, width, height);
        recording.placed = names.drawImage(lettering, rect, width / rect.width, recording.placed);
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

    setOwnerBorders: (visible: boolean) => app.set_owner_borders(visible),

    /** Show or hide the borders of states and provinces, inside a country. */
    setInnerBorders: (visible: boolean) => app.set_inner_borders(visible),

    showNames: (visible: boolean) => names.setVisible(visible),

    setTheme: (theme: MapTheme) => app.set_theme(theme),

    /** Zoom by `steps` scroll lines about a canvas point in logical pixels. */
    zoomAbout: (x: number, y: number, steps: number) => app.zoom_about(x, y, steps),

    fitMap: () => app.fit_map(),

    fitWorldRect: (rect: { x: number; y: number; width: number; height: number }) => {
      app.fit_world_rect(rect.x, rect.y, rect.width, rect.height);
    },

    jumpToColorId: (colorId: number, insets: WasmViewportInsets) => {
      return app.jump_to_color_id(colorId, insets);
    },

    view: () => app.view(),

    returnToView: (view: WasmCameraView) => app.return_to_view(view),

    frameLand: (land: LandGroups, insets: WasmViewportInsets) => {
      return app.frame_land(land, insets);
    },

    revealPress: (at: CanvasPoint, insets: WasmViewportInsets) => {
      return app.reveal_press(at.x, at.y, insets);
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
  renderer: ReturnType<PdxMapRenderer["create_screenshot_renderer"]>;
};

function closeExport({ canvas, renderer }: MapExport) {
  renderer.free();
  // A browser holds only a few WebGL2 contexts at once, and keeps one until it
  // is lost or collected.
  canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
}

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
  /** The lines on the map, when they changed with the colors. */
  lines?: BorderLines;
};

type BoxSelectDrag = {
  start: { x: number; y: number };
  current: { x: number; y: number };
  operation: SelectionOp;
  resolution: "entity" | "location";
};

export type LocationHoverChangeEvent =
  | {
      kind: "update";
      locationIdx: number;
    }
  | { kind: "clear" };

/** A point of the map's canvas, in CSS pixels. */
export type CanvasPoint = { x: number; y: number };

export type LocationClickChangeEvent =
  | { kind: "update"; locationIdx: number; modifiers: number }
  /** A finger stayed on the location, which adds its country or market, or takes it out. */
  | { kind: "hold"; locationIdx: number }
  | { kind: "clear" };

export type CursorHint = "default" | "move" | "crosshair";

export async function initialize(port: MessagePort, level: LogLevel) {
  const endpoint = mapGameEndpoint();
  expose(endpoint, port);

  const { module } = await initialized;
  timeSync("Setup Map Wasm", () => module.setup_pdx_map_wasm(level));
}
