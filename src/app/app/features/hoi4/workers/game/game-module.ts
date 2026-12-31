import { proxy, transfer, wrap } from "comlink";
import type { LoadSteps } from "@/features/map/gameWorkers";
import type { CanvasPoint, MapDataSync, MapEndpoint } from "@/features/map/map-module";
import { download } from "@/lib/download";
import { timeAsync, timeSync } from "@/lib/timeit";
import * as wasm from "@/wasm/wasm_hoi4";
import type { Hover, MapView } from "@/wasm/wasm_hoi4";
import { hoi4Bundle } from "../../bundleUrls";
import { wasmReady } from "../wasm";
import { drawScreenshotCaption } from "./screenshotCaption";
import type { CaptionText } from "./screenshotCaption";
import { searchIn } from "./search";

/** The front of a war: a line that stays off specks of land. Across the foot of Denmark it is short. */
const FRONT_STYLE = {
  color: 0x14171b,
  width: 4.5,
  casingColor: 0xfcfcf9,
  casingWidth: 1.5,
  minOpen: 12,
  minClosed: 140,
};

interface MapInput {
  /** Null on water and on land that nobody holds */
  hover: (location: number | null) => void;
  press: (location: number, at: CanvasPoint) => void;
}

let map: MapEndpoint | null = null;
let openSave: { input: MapInput; close: () => void } | null = null;

export async function initialize(port: MessagePort) {
  map = wrap<MapEndpoint>(port);
  // The handlers stay while the save changes.
  map.onLocationHoverUpdate(
    proxy((event) => openSave?.input.hover(event.kind === "update" ? event.locationIdx : null)),
  );
  map.onLocationClickUpdate(
    proxy((event, at) => {
      if (event.kind !== "clear") openSave?.input.press(event.locationIdx, at);
    }),
  );
  void map.describeWorld({ width: 5632, height: 2048, borderLines: true, boxSelect: false });
}

/** The saves that share a map share these too. */
let gameFiles: Promise<wasm.Hoi4GameFiles> | null = null;

/** The version as it stands near the start of a text and of a binary save: "v1.20.2.1.0f3f (cd8b)" */
const HEAD_VERSION = /v(\d+\.\d+\.\d+)[.\w]* \([\da-f]{4}\)/;

/** Null when the map that shows is of other game files. It keeps the save before it until `show`. */
export async function loadSave(file: File, { chooseFiles, onProgress }: LoadSteps) {
  if (!map) throw new Error("The map worker is not connected");
  const endpoint = map;
  openSave?.close();
  openSave = null;

  const { memory } = await wasmReady;
  onProgress(10, "Reading save file");
  const parse = () => timeAsync("Parse HOI4 save", async () => wasm.Hoi4ParsedSave.read(file));
  // The map and the game files are fetched while the parser holds this worker.
  const head = await file.slice(0, 4096).text();
  const early = HEAD_VERSION.exec(head)?.[1] ?? null;
  const parsed = early === null ? await parse() : null;
  const version = early ?? parsed?.version() ?? null;
  const bundle = hoi4Bundle(version ?? "");
  if (!(await chooseFiles(bundle, version ?? ""))) {
    parsed?.free();
    return null;
  }
  if (bundle)
    gameFiles ??= download(bundle.urls.game)
      .then((blob) => blob.arrayBuffer())
      .then((zip) =>
        timeSync("Read HOI4 game files", () => wasm.Hoi4GameFiles.read(new Uint8Array(zip))),
      );
  const save = parsed ?? (await parse());
  const isMeltable = save.is_meltable();
  onProgress(30, "Loading game data");
  const files = await gameFiles;
  const world = timeSync("Open HOI4 world", () =>
    files ? save.open(files) : save.open_without_game(),
  );
  const summary = world.summary();
  onProgress(20, "Drawing the map");

  /** The map gets nothing of this save until `show` sends its land. */
  let held = true;
  let view: MapView = {
    mode: "factions",
    war: undefined,
    country: undefined,
    city: undefined,
    isDark: false,
  };
  /** The view whose names and front the map has */
  let lettered: MapView | null = null;
  let hoverCallback: ((hover: Hover | null) => void) | null = null;
  let pressCallback: ((row: number, at: CanvasPoint) => void) | null = null;

  // A copy of its own is much quicker to send than a part of the wasm memory.
  const copy = (buffer: wasm.BufferParts) =>
    new Uint32Array(memory.buffer, buffer.ptr(), buffer.len()).slice();
  const sendMap = (parts: MapDataSync) =>
    endpoint.syncMapData(
      transfer(
        parts,
        [
          parts.colors,
          parts.flags,
          parts.names?.locations,
          parts.lines?.sides,
          parts.lines?.facing,
        ].flatMap((part) => (part ? [part.buffer as ArrayBuffer] : [])),
      ),
    );
  /** The names and the front, which only another war or city changes */
  const lettering = (): Pick<MapDataSync, "names" | "lines"> => {
    if (lettered && lettered.war === view.war && lettered.city === view.city) return {};
    lettered = view;
    const names = world.map_names(view);
    const front = world.front(view);
    const parts = {
      names: { names: names.names(), locations: names.locations() },
      lines: front && { sides: front.sides(), facing: front.facing(), style: FRONT_STYLE },
    };
    names.free();
    front?.free();
    return parts;
  };
  const syncView = () =>
    sendMap({
      colors: copy(world.location_color_data()),
      flags: copy(world.location_flag_data()),
      ...lettering(),
    });
  const syncSave = async () => {
    const locations = copy(world.location_arrays());
    const groupingTable = world.grouping_table();
    await endpoint.syncSave(
      transfer({ locations, groupingTable }, [
        locations.buffer,
        groupingTable.buffer as ArrayBuffer,
      ]),
    );
    lettered = null;
    await syncView();
  };

  openSave = {
    input: {
      hover: (location) => {
        if (held) return;
        hoverCallback?.(location === null ? null : (world.hover(location, view) ?? null));
      },
      press: (location, at) => {
        const land = held ? undefined : world.hover(location, view);
        if (land) pressCallback?.(land.holder, at);
      },
    },
    close: () => world.free(),
  };

  let search: ReturnType<typeof searchIn> | null = null;

  return proxy({
    hasMap: () => summary.hasMap,
    getInfo: () => ({
      summary,
      isMeltable,
      /** Its flags are of this version. */
      bundleVersion: bundle?.version ?? null,
    }),
    show: async (isNewMap: boolean) => {
      if (!summary.hasMap) return;
      if (isNewMap) await endpoint.openView();
      // The map needs the land of a save before the colors of a view.
      held = false;
      await syncSave();
    },
    /** Paint the map, and say what its colors mean. */
    setView: async (next: MapView) => {
      view = next;
      world.show(view);
      if (!held && summary.hasMap) await syncView();
      return world.legend(view);
    },
    highlight: (row: number | null) => {
      world.highlight(row);
      if (!held && summary.hasMap) void sendMap({ flags: copy(world.location_flag_data()) });
    },
    onHover: (callback: (hover: Hover | null) => void) => {
      hoverCallback = callback;
    },
    onPress: (callback: (row: number, at: CanvasPoint) => void) => {
      pressCallback = callback;
    },
    getCountryPage: (row: number) => world.country_page(row) ?? null,
    getSideFactories: (war: number | null) => world.side_factories(war),
    getCountryFactories: (rows: readonly number[]) =>
      world.country_factories(Uint32Array.from(rows)),
    getWarLand: (row: number, isOnePiece: boolean) => [...world.war_land(row, isOnePiece)],
    getCountryLand: (row: number) => [...world.country_land(row)],
    search: (query: string) => (search ??= searchIn(world.search_entries()))(query),
    drawScreenshotCaption: (text: CaptionText, fullResolution: boolean) => {
      const legend = world.legend(view);
      const caption = drawScreenshotCaption({ ...text, legend }, fullResolution);
      return transfer(caption, [caption]);
    },
    getScriptValues: (row: number) =>
      timeSync("Read HOI4 script values", () =>
        wasm.read_script_values(file, summary.countries[row].tag),
      ),
    // The save is read again, so that no worker keeps it in memory.
    melt: async () => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      return timeSync("Melt HOI4 save", () => wasm.melt(bytes));
    },
  });
}
