import type { Eu5Snapshot, Eu5SnapshotDescriptor } from "../../history/analysisTypes";
import { LatestRequest } from "../../history/latestRequest";
import { FrameReader } from "@/features/campaign/analysis/framePort";
import { clickChange, restoreCampaignView } from "./restoreCampaignView";
import type { CarriedView } from "../../campaignCarry";
import { fetchOk } from "@/lib/fetch";
import type {
  MapEndpoint,
  LocationClickChangeEvent,
  LocationHoverChangeEvent,
  MapDataSync,
  MapNames,
  CanvasPoint,
} from "@/features/map/map-module";
import type { BoxSelectCommitEvent } from "@/features/map/boxSelect";
import { drawScreenshotCaption } from "./screenshotCaption";
import { eu5SaveFileUrl } from "../../store/types";
import type { Eu5ParsedSave } from "../../store/types";
import { timeAsync, timeSync } from "@/lib/timeit";
import { streamGamestate } from "@/lib/gamestate_stream";
import { fold } from "@/lib/fold";
import init, * as wasm_eu5 from "../../../../wasm/wasm_eu5";
import { readColumns } from "@/lib/wasmColumns";
import type { Scope, TableName, Tables } from "../../tables/types";
import type {
  CountryDetail,
  MarketGoodDetail,
  PriceHistory,
  FilterSubjectData,
  SelectionOp,
  UiCountryId,
  MapMode,
  MapSubjectData,
  DisplayData,
  GradientConfig,
  GradientPalette,
  SelectionSummaryData,
  Eu5DateComponents,
  TimelineChange,
  TimelineData,
  MapChangeData,
} from "../../../../wasm/wasm_eu5";
import wasmPath from "../../../../wasm/wasm_eu5_bg.wasm?url";
import tokenPath from "../../../../../../../assets/tokens/eu5.bin?url";
import { proxy, transfer, wrap } from "comlink";

const tokensTask = fetchOk(tokenPath).then((x) => x.arrayBuffer());

const paletteToCss = (palette: GradientPalette): string => {
  const stops = wasm_eu5
    .palette_stops(palette)
    .map((s) => `${s.color} ${(s.offset * 100).toFixed(2)}%`)
    .join(", ");
  return `linear-gradient(to right, ${stops})`;
};
const initialized = (async () => {
  const result = await timeAsync("Load EU5 Wasm module", () => init({ module_or_path: wasmPath }));

  return { memory: result.memory };
})();

/** Set once, before the first parse; every parse reads binary tokens. */
const tokensReady = Promise.all([initialized, tokensTask]).then(([, tokens]) =>
  timeSync("Set EU5 Tokens", () => wasm_eu5.set_tokens(new Uint8Array(tokens))),
);

/** Where a load gets the bundles of the save's patch. */
type GameBundleSource = {
  /** Reuse bundles only when the save patch matches the current map. */
  selectVersion: (version: string) => Promise<string | null>;
  fetch: () => Promise<Uint8Array>;
  fetchLocalization: () => Promise<Uint8Array>;
};

type OpenedBundles = {
  game: Promise<wasm_eu5.Eu5WasmGameBundle>;
  localization: Promise<wasm_eu5.Eu5WasmLocalizationBundle>;
};

/** Retain game bundles across compatible saves. */
let bundles: OpenedBundles | null = null;

function openBundles(source: GameBundleSource): OpenedBundles {
  if (bundles !== null) {
    return bundles;
  }

  const opened: OpenedBundles = {
    game: source
      .fetch()
      .then((data) => timeSync("Create game bundle", () => wasm_eu5.Eu5WasmGameBundle.open(data))),
    localization: source
      .fetchLocalization()
      .then((data) =>
        timeSync("Create localization bundle", () => wasm_eu5.Eu5WasmLocalizationBundle.open(data)),
      ),
  };

  const forget = () => {
    if (bundles === opened) bundles = null;
  };
  opened.game.catch(forget);
  opened.localization.catch(forget);

  bundles = opened;
  return opened;
}

/**
 * What changed the selection, when a command did not: a new date or map mode, which can leave its
 * land as it was, or a press on the map.
 */
export type SelectionCause =
  | { kind: "view"; hasNewLand: boolean }
  | { kind: "press"; at: CanvasPoint };

export type SelectionListener = (
  data: SelectionSummaryData,
  gradient?: GradientConfig,
  cause?: SelectionCause,
) => void | Promise<void>;

/** A figure of each market, which the map shows in place of the markets' own colors */
export interface MarketTones {
  /** The keys of the markets. Land of any other is gray, as land that nobody owns. */
  markets: Uint32Array;
  /** Packed, one for each market */
  colors: Uint32Array;
  caption: ToneCaption;
}

/** The colors that the land of a country had, each from a day on */
export interface LandTones {
  locations: Uint32Array;
  days: Uint32Array;
  /** Packed */
  colors: Uint32Array;
  caption: ToneCaption;
}

/** What a picture of the map says of its tones */
type ToneCaption = Pick<wasm_eu5.ScreenshotOverlayData, "title" | "body">;

type MapEvents = {
  hover: (event: LocationHoverChangeEvent) => void;
  click: (event: LocationClickChangeEvent, at: CanvasPoint) => void;
  boxSelect: (event: BoxSelectCommitEvent) => Promise<void>;
};

type OpenSave = {
  /** Route input to the displayed save during a transition. */
  events: MapEvents | null;
  close: () => void;
};

let openSave: OpenSave | null = null;

/**
 * Set while the map shows a snapshot over the loaded save. Hover and box
 * select then do nothing, and a click goes here instead of to the save.
 */
let previewClick: ((event: LocationClickChangeEvent) => void) | null = null;

/** Keep map input away from the loaded save while the map shows a snapshot. */
export function setInputGate(onClick: ((event: LocationClickChangeEvent) => void) | null) {
  // The tooltip must not show live data for a past date.
  if (onClick && !previewClick) openSave?.events?.hover({ kind: "clear" });
  previewClick = onClick;
}

/** The result of a snapshot paint. */
export type OverlayReply = {
  /** False when the map refused the frame because a newer token came first. */
  accepted: boolean;
  gradient: GradientConfig | null;
  observation: Eu5SnapshotDescriptor;
};

function closeSave() {
  const save = openSave;
  openSave = null;
  save?.close();
}

type SearchIndexes = {
  countries: ReturnType<wasm_eu5.Eu5App["get_countries"]>["countries"];
  /** What a query finds, by its folded texts: the countries with land, and all locations */
  entries: { country: SearchEntry[]; location: SearchEntry[] };
};
type SearchEntry = { result: SearchResult; name: string; tag?: string };
export type SearchResult =
  | { kind: "country"; id: UiCountryId; name: string; tag: string }
  | { kind: "location"; id: number; name: string };

// Indexes follow their parsed save without preventing eviction.
const indexes = new WeakMap<wasm_eu5.Eu5App, SearchIndexes>();

/** The names on the map, read out of wasm memory. A recording names `all`. */
function mapNames(app: wasm_eu5.Eu5App, all: boolean): MapNames {
  const found = app.map_names(all);
  try {
    return {
      names: found.names(),
      locations: found.locations(),
      edgeOnMixedLand: app.has_land_tones(),
    };
  } finally {
    found.free();
  }
}

const readTable: { [K in TableName]: (app: wasm_eu5.Eu5App) => Tables[K] } = {
  countries: (app) => readColumns(app.country_table()),
  locations: (app) => readColumns(app.location_table()),
  pops: (app) => readColumns(app.pop_table()),
  buildings: (app) => readColumns(app.building_table()),
  trade: (app) => readColumns(app.trade_table()),
  countryGoods: (app) => readColumns(app.country_goods_table()),
  records: (app) => readColumns(app.record_table()),
  ownership: (app) => readColumns(app.ownership_table()),
  populationChange: (app) => readColumns(app.population_change_table()),
  flows: (app) => readColumns(app.flow_table()),
  wars: (app) => app.wars(),
  hegemons: (app) => app.hegemons(),
};

function searchIndexes(app: wasm_eu5.Eu5App) {
  let index = indexes.get(app);
  if (!index) {
    const { countries } = timeSync("Build country index", () => app.get_countries());
    const { locations } = timeSync("Build location index", () => app.get_locations());
    index = {
      countries,
      entries: {
        // A country without land has nothing to select on the map.
        country: countries
          .filter(({ landed }) => landed)
          .map(({ country: { name }, id, tag }) => ({
            result: { kind: "country", id, name, tag },
            name: fold(name),
            tag: fold(tag),
          })),
        location: locations.map(({ location: { key: id, name } }) => ({
          result: { kind: "location", id, name },
          name: fold(name),
        })),
      },
    };
    indexes.set(app, index);
  }
  return index;
}

/** An exact tag or name comes first, then the names that start with the query. */
function find(entries: readonly SearchEntry[], wanted: string): SearchResult[] {
  const exact: SearchResult[] = [];
  const starts: SearchResult[] = [];
  const contains: SearchResult[] = [];
  for (const { result, name, tag } of entries) {
    if (name === wanted || tag === wanted) exact.push(result);
    else if (name.startsWith(wanted)) starts.push(result);
    else if (name.includes(wanted) || tag?.includes(wanted)) contains.push(result);
  }
  return [...exact, ...starts, ...contains];
}

let workQueue: Promise<unknown> = Promise.resolve();
function serialize<T>(run: () => Promise<T>): Promise<T> {
  const job = workQueue.then(run);
  workQueue = job.catch(() => {});
  return job;
}

/**
 * Release the current save before parsing to limit memory use.
 * With `hold`, defer map changes until the caller restores the view and calls `show`.
 */
async function parseApp(
  saveData: Blob,
  gameBundle: GameBundleSource,
  onProgress?: (increment: number, stage: string) => void,
  beforeLocalize?: (workspace: wasm_eu5.Eu5WasmWorkspace) => Promise<void>,
  diagnose = true,
): Promise<wasm_eu5.Eu5App | null> {
  const [, tokens] = await Promise.all([initialized, tokensTask, tokensReady]);
  onProgress?.(10, "Parsing gamestate");
  const saveParser = await timeAsync("Initialize Save Parser", () =>
    wasm_eu5.SaveLoader.open(saveData),
  );
  const metadata = saveParser.meta();
  const version = `${metadata.version.major}.${metadata.version.minor}`;
  if ((await gameBundle.selectVersion(version)) === null) {
    saveParser.free();
    return null;
  }
  const { game: gameBundleTask, localization: localizationTask } = openBundles(gameBundle);
  // Decompress in another worker while this one parses.
  const stream = saveParser.has_compressed_gamestate() ? streamGamestate(saveData) : null;
  const gamestate = await (async () => {
    try {
      const source = await stream?.source;
      return timeSync("Parse Gamestate", () =>
        source ? saveParser.parse_gamestate_from(source) : saveParser.parse_gamestate(),
      );
    } catch (originalError) {
      if (!diagnose) throw originalError;
      const { diagnoseEu5Save } = await import("./eu5-diagnostics");
      await diagnoseEu5Save(saveData, tokens);
      throw originalError;
    } finally {
      stream?.close();
    }
  })();
  onProgress?.(30, "Loading game data");

  const gameBundleWasm = await gameBundleTask;
  onProgress?.(5, "Building workspace");

  // Build the workspace first so the map worker can begin syncing
  // GPU buffers in parallel with the localization fetch.
  const workspace = timeSync("Initialize workspace", () =>
    wasm_eu5.Eu5WasmWorkspace.init(gamestate, gameBundleWasm),
  );
  onProgress?.(3, "Syncing locations");

  await beforeLocalize?.(workspace);
  const localizationBundle = await localizationTask;
  return workspace.localize(localizationBundle);
}

export const loadSave = (...args: Parameters<typeof loadSaveInner>) =>
  serialize(() => loadSaveInner(...args));

const loadSaveInner = async (
  {
    save,
    data: saveData,
    hold,
  }: {
    save: Eu5ParsedSave;
    data: Blob;
    hold: boolean;
  },
  {
    gameBundle,
    onProgress,
  }: {
    gameBundle: GameBundleSource;
    onProgress?: (increment: number, stage: string) => void;
  },
) => {
  // Wasm memory does not shrink, so the open save goes before this one is
  // parsed. Two gamestates at once would raise the memory of the page for
  // the rest of the session.
  closeSave();

  // Melt reads the save again, so that the worker does not keep a large
  // file in memory.
  const readFile = async () =>
    save.kind === "file"
      ? save.file.arrayBuffer()
      : fetchOk(eu5SaveFileUrl(save.saveId)).then((response) => response.arrayBuffer());

  const [wasm] = await Promise.all([initialized, tokensTask, tokensReady]);
  onProgress?.(5, "Reading save file");

  if (!mapEndpoint) throw new Error("Map endpoint not initialized");
  const map = mapEndpoint;
  /** A workspace has no names yet, because the save's text is not loaded. */
  const syncSave = (source: wasm_eu5.Eu5WasmWorkspace | wasm_eu5.Eu5App, names?: MapNames) => {
    const buffer = source.location_arrays();
    const locationArray = new Uint32Array(wasm.memory.buffer, buffer.ptr(), buffer.len());

    // Making a clone in the web worker instead of having the channel do a
    // structured clone is 100x faster on firefox. Decreased latency from 600ms
    // to 6ms.
    const locations = new Uint32Array(locationArray);
    const groupingTable = source.grouping_table();
    const buffers = [locations.buffer, groupingTable.buffer];
    if (names) buffers.push(names.locations.buffer);
    return map.syncSave(transfer({ locations, groupingTable, names }, buffers));
  };

  const app = await parseApp(saveData, gameBundle, onProgress, async (workspace) => {
    if (!hold) {
      map
        .openView(workspace.opening_location())
        .catch((error: unknown) => console.warn("Failed to open the map view", error));
      await syncSave(workspace);
    }
  });
  if (!app) return null;
  let held = hold;

  // Search indexes belong only to the currently open save.
  const { entries } = searchIndexes(app);

  // Render each palette into a CSS gradient string once. The palette stops
  // come from Rust (single source of truth with the shader); the FE only ever
  // sees opaque CSS strings keyed by palette tag.
  const paletteGradients: Record<GradientPalette, string> = {
    eu5: paletteToCss("eu5"),
    change: paletteToCss("change"),
  };

  const cloneBuffer = (buffer: { ptr(): number; len(): number }) => {
    const values = new Uint32Array(wasm.memory.buffer, buffer.ptr(), buffer.len());
    return new Uint32Array(values);
  };

  // Apply changed buffers together. A held save waits until `show`.
  const syncMapData = (data: MapDataSync) => {
    if (held) return Promise.resolve();
    const buffers = [data.colors?.buffer, data.flags?.buffer, data.names?.locations.buffer].filter(
      (x) => x !== undefined,
    );
    return map.syncMapData(transfer(data, buffers));
  };
  /** A film does not show the filter, so its names are not only of that. */
  let recording = false;
  /** Whether the names that the map has are only those of its scope. */
  let namesScoped = false;
  const currentNames = () => {
    namesScoped = app.is_map_scoped();
    // The land tones reach past the filter, so the names do too.
    return mapNames(app, recording || app.has_land_tones());
  };
  // The first sync had no names, because the save's text was not loaded yet.
  // A held save gets its names when it shows.
  if (!held) void syncMapData({ names: currentNames() });

  const syncFlagData = () => syncMapData({ flags: cloneBuffer(app.location_flag_data()) });

  const syncChangedData = (change: MapChangeData, { names = true } = {}) => {
    // A held save shows nothing yet, and `show` sends all of it.
    if (held || (!change.colorsChanged && !change.flagsChanged)) {
      return Promise.resolve();
    }
    // A new date, mode or filter can change the names. They go with the
    // colors and flags, so that they show on one frame.
    return syncMapData({
      colors: change.colorsChanged ? cloneBuffer(app.location_color_data()) : undefined,
      flags: change.flagsChanged ? cloneBuffer(app.location_flag_data()) : undefined,
      names: names ? currentNames() : undefined,
    });
  };

  /** The tones that pages asked for during a recording. A film keeps the colors that it began with. */
  const tonesAfterFilm: (() => MapChangeData)[] = [];
  const tone = async (
    caption: ToneCaption | undefined,
    paint: () => MapChangeData,
    options?: { names: boolean },
  ) => {
    const apply = () => {
      toneCaption = caption;
      return paint();
    };
    if (recording) tonesAfterFilm.push(apply);
    else await syncChangedData(apply(), options);
  };

  const syncGroupingTable = () => {
    if (held) return Promise.resolve();
    const raw = app.grouping_table();
    return map.syncGroupingTable(transfer(raw, [raw.buffer]));
  };

  const syncAll = (change: MapChangeData) => {
    const p = syncChangedData(change);
    syncGroupingTable();
    return p;
  };

  // Push selection state and the gradient produced by the most recent mutation
  // back to the UI. `gradient` is undefined when the mode produces no gradient
  // (e.g. political, markets, religion).
  const pushSelection = (gradient?: GradientConfig, cause?: SelectionCause) =>
    selectionCallback?.(app.get_selection_summary(), gradient, cause);

  // Run a selection mutation, sync GPU buffers, and push the new state. The
  // push has its own channel, so wait for it: a caller that awaits a command
  // then reads the new selection.
  const afterMutation = async (change: MapChangeData, cause?: SelectionCause) => {
    await Promise.all([
      // A pick leaves the names as they are, and to place them again has a cost.
      syncChangedData(change, { names: app.is_map_scoped() !== namesScoped }),
      pushSelection(change.gradient ?? undefined, cause),
    ]);
  };

  const events: MapEvents = {
    hover: (event) => {
      // Hover resolution is synchronous and worker messages are ordered. If
      // this handler becomes asynchronous, carry a generation through it.
      app.clear_highlights();

      if (event.kind === "update") {
        app.handle_location_hover(event.locationIdx);
        hoverDisplayCallback?.(app.get_hover_data(event.locationIdx));
      } else if (event.kind === "clear") {
        hoverDisplayCallback?.({ kind: "clear" });
      }

      syncFlagData();
    },

    click: (event, at) => {
      afterMutation(clickChange(app, event), { kind: "press", at });
    },

    boxSelect: (event) => {
      const change = app.change_area(event.operation, event.locationIdxs);
      // The map keeps the area highlight until these flags show. They include
      // the hover, so that the highlight does not go off for a frame.
      app.clear_highlights();
      if (event.hoverLocationIdx !== null) {
        app.handle_location_hover(event.hoverLocationIdx);
        hoverDisplayCallback?.(app.get_hover_data(event.hoverLocationIdx));
      }
      return afterMutation(change);
    },
  };

  /** Of the tones on the map. Another map mode ends both. */
  let toneCaption: ToneCaption | undefined;
  let frameSource: { id: string; reader: FrameReader<Eu5Snapshot> } | undefined;
  const opened: OpenSave = {
    events: held ? null : events,
    close: () => {
      frameSource?.reader.close();
      void overlays.stop();
      app.free();
    },
  };
  openSave = opened;

  // Paint a snapshot into the overlay. The buffers of this save do not change.
  const overlays = new LatestRequest<
    { snapshotId: string; mode: MapMode; token: number },
    OverlayReply
  >(async ({ snapshotId, mode, token }, current) => {
    if (!frameSource) throw Error("Campaign frame connection is not ready");
    const { descriptor, data } = await frameSource.reader.read(snapshotId);
    if (!current() || openSave !== opened) throw new DOMException("Date changed", "AbortError");
    const paint = app.paint_map_projection(mode, data);
    const { colors, flags, groups, change } = paint;
    paint.free();
    const accepted = await map.presentOverlay(
      transfer({ token, colors, flags, groups }, [colors.buffer, flags.buffer, groups.buffer]),
    );
    return { accepted, gradient: change.gradient ?? null, observation: descriptor };
  });
  return proxy({
    show: async (): Promise<void> => {
      if (!held || openSave !== opened) return;
      held = false;
      await syncSave(app, currentNames());
      if (openSave === opened) opened.events = events;
    },
    getMapLayoutKey: () => {
      if (openSave !== opened) throw new DOMException("Save changed", "AbortError");
      return app.map_projection_layout_key();
    },
    connectMapFrames: (id: string, port: MessagePort | null) => {
      if (!port && frameSource?.id !== id) return;
      frameSource?.reader.close();
      frameSource = port ? { id, reader: new FrameReader<Eu5Snapshot>(port) } : undefined;
    },
    stopOverlay: () => overlays.stop(),
    presentOverlay: (snapshotId: string, mode: MapMode, token: number) =>
      overlays.request({ snapshotId, mode, token }),
    setMapMode: async (mode: MapMode): Promise<TimelineChange> => {
      if (mode !== app.get_map_mode()) toneCaption = undefined;
      const change = app.set_map_mode(mode);
      await syncAll(change);
      if (openSave !== opened) throw new DOMException("Save changed", "AbortError");
      pushSelection(change.gradient ?? undefined, {
        kind: "view",
        hasNewLand: change.selectionChanged,
      });
      return change;
    },
    /** The names of the whole map come, also with a filter, until the recording ends. */
    setRecording: (next: boolean) => {
      recording = next;
      for (const apply of tonesAfterFilm.splice(0)) apply();
      return syncMapData({
        colors: cloneBuffer(app.location_color_data()),
        flags: cloneBuffer(app.location_flag_data()),
        names: currentNames(),
      });
    },
    getTimeline: (): TimelineData => {
      return app.get_timeline();
    },
    setTimelineDate: async (date: Eu5DateComponents): Promise<TimelineChange> => {
      const before = app.get_map_mode();
      const change = app.set_timeline_date(date);
      // A date can force the political mode, which is a mode change like any
      // other; a move inside one mode repaints locations only.
      if (change.mapMode !== before) {
        toneCaption = undefined;
        await syncAll(change);
        pushSelection(change.gradient ?? undefined, {
          kind: "view",
          hasNewLand: change.selectionChanged,
        });
      } else {
        // Push before the await, in order with the pushes of later clicks.
        if (change.selectionChanged) {
          pushSelection(change.gradient ?? undefined, { kind: "view", hasNewLand: true });
        }
        // New owners regroup the locations for box selection.
        await (change.colorsChanged ? syncAll(change) : syncChangedData(change));
      }
      return change;
    },
    getPaletteGradients: () => paletteGradients,
    getSaveMetadata: () => app.meta(),
    drawScreenshotCaption: (fullResolution: boolean) => {
      const { height } = wasm_eu5.map_settings();
      const data = { ...app.get_overlay_data(), ...toneCaption };
      const caption = drawScreenshotCaption(data, fullResolution, height);
      return transfer(caption, [caption]);
    },
    melt: async (): Promise<Blob> => {
      // We re-read the save file so that we don't have to keep a potentially
      // large, uncompressed file in memory.
      const saveData = await timeAsync("Read Save File", () => readFile());
      return timeSync("Melt save file", () => wasm_eu5.melt(new Uint8Array(saveData)));
    },
    onHoverDisplayUpdate: (callback: (data: DisplayData) => void) => {
      hoverDisplayCallback = callback;
    },
    onSelectionUpdate: (callback: SelectionListener) => {
      selectionCallback = callback;
    },
    changeFilter: (op: SelectionOp, subject: FilterSubjectData) =>
      afterMutation(app.change_filter(op, subject)),
    /** Take a part out, as if it was never asked for. */
    dropFilterPart: (subject: FilterSubjectData) => afterMutation(app.drop_filter_part(subject)),
    setFocusedLocation: (locationIdx: number) =>
      afterMutation(app.set_focused_location(locationIdx)),
    clearFocus: () => afterMutation(app.clear_focus()),
    clearFocusOrSelection: () => afterMutation(app.clear_focus_or_selection()),
    selectPlayers: () => afterMutation(app.change_filter("replace", { kind: "players" })),
    clearSelection: () => afterMutation(app.clear_selection()),
    highlightMapHoverTarget: (target: MapSubjectData) => {
      app.highlight(target);
      return syncFlagData();
    },
    clearMapHoverHighlight: () => {
      app.clear_highlights();
      return syncFlagData();
    },
    /** Show only these locations in full, or all with null, until the selection changes. */
    narrowMap: (locationIdxs: Uint32Array | null, listed = false) =>
      syncChangedData(app.narrow_map(locationIdxs, listed), { names: false }),
    /** Paint the markets in these colors, or in their own with null, until the map mode changes. */
    toneMarkets: (tones: MarketTones | null) =>
      tone(tones?.caption, () => app.tone_markets(tones?.markets, tones?.colors), {
        names: false,
      }),
    /** Paint the land in the political mode in these colors, each from its day on, or in its owners' with null, until the map mode changes. */
    toneLand: (tones: LandTones | null) =>
      tone(tones?.caption, () => app.tone_land(tones?.locations, tones?.days, tones?.colors)),
    /** Move the stroke of the selection to this subject, or give it back with null, until the selection changes. */
    outline: (subject: MapSubjectData | null) =>
      syncChangedData(app.outline(subject), { names: false }),
    getTable: (name: TableName): Tables[TableName] =>
      timeSync(`Read ${name} table`, () => readTable[name](app)),
    getScope: (): Scope => readColumns(app.scope()),
    getCountryDetail: (countryRow: number): CountryDetail => app.country_detail(countryRow),
    getMarketGoodDetail: (marketRow: number, goodRow: number): MarketGoodDetail | null =>
      app.market_good_detail(marketRow, goodRow) ?? null,
    getPriceHistories: (marketRows: readonly number[]): PriceHistory[] =>
      app.price_histories(Uint32Array.from(marketRows)),

    restoreCampaignView: async (carry: CarriedView) => {
      const restored = restoreCampaignView(app, carry);
      await syncAll(restored.change);
      return restored;
    },

    searchEntities: (query: string): SearchResult[] => {
      const wanted = fold(query);
      if (!wanted) return [];
      return [...find(entries.country, wanted), ...find(entries.location, wanted)].slice(0, 20);
    },

    getLocationColorId: (locationIdx: number): number | null => {
      return app.center_at(locationIdx) ?? null;
    },

    getSubjectLandGroups: () => app.subject_land_groups(),
  });
};

let mapEndpoint: MapEndpoint | null = null;
let hoverDisplayCallback: ((data: DisplayData) => void) | null = null;
let selectionCallback: SelectionListener | null = null;

export async function initialize(port: MessagePort, level: wasm_eu5.LogLevel) {
  const map = wrap<MapEndpoint>(port);
  mapEndpoint = map;

  // Keep input handlers stable while changing the active save.
  map.onLocationHoverUpdate(
    proxy((event) => {
      if (!previewClick) openSave?.events?.hover(event);
    }),
  );
  map.onLocationClickUpdate(
    proxy((event, at) => (previewClick ? previewClick(event) : openSave?.events?.click(event, at))),
  );
  map.onBoxSelectCommit(
    proxy((event) => (previewClick ? undefined : openSave?.events?.boxSelect(event))),
  );

  await initialized;
  timeSync("Setup EU5 Wasm", () => wasm_eu5.setup_eu5_wasm(level));
  void map.describeWorld(wasm_eu5.map_settings());
}
