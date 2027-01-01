import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MapReply } from "./game-module";
import type { Eu5Snapshot } from "../../history/analysisTypes";
import { serveFrames } from "@/features/campaign/analysis/framePort";
import type { GradientConfig } from "@/wasm/wasm_eu5";
import type { LocationClickChangeEvent, LocationHoverChangeEvent } from "@/features/map/map-module";
import type { BoxSelectCommitEvent } from "@/features/map/boxSelect";

const mocks = vi.hoisted(() => ({
  app: {} as Record<string, ReturnType<typeof vi.fn> | (() => unknown)>,
  map: {
    describeWorld: vi.fn(),
    syncSave: vi.fn(),
    syncMapData: vi.fn(),
    syncGroupingTable: vi.fn(),
    presentOverlay: vi.fn(),
    onLocationHoverUpdate: vi.fn(),
    onLocationClickUpdate: vi.fn(),
    onBoxSelectCommit: vi.fn(),
  },
}));
vi.mock("comlink", () => ({
  proxy: (value: unknown) => value,
  transfer: (value: unknown) => value,
  wrap: () => mocks.map,
}));
vi.mock("@/lib/fetch", () => ({ fetchOk: async () => new Response(new Uint8Array()) }));
vi.mock("@/lib/timeit", () => ({
  timeSync: (_name: string, run: () => unknown) => run(),
  timeAsync: (_name: string, run: () => unknown) => run(),
}));
vi.mock("@/wasm/wasm_eu5", () => ({
  default: async () => ({ memory: { buffer: new ArrayBuffer(0) } }),
  set_tokens: vi.fn(),
  setup_eu5_wasm: vi.fn(),
  map_settings: vi.fn(),
  palette_stops: () => [],
  SaveLoader: {
    open: async () => ({
      meta: () => ({ version: { major: 1, minor: 0 } }),
      has_compressed_gamestate: () => false,
      parse_gamestate: vi.fn(),
    }),
  },
  Eu5WasmGameBundle: { open: vi.fn() },
  Eu5WasmLocalizationBundle: { open: vi.fn() },
  Eu5WasmWorkspace: { init: () => ({ localize: () => mocks.app }) },
}));

const gradient: GradientConfig = {
  scale: "linear",
  palette: "eu5",
  minValue: 0,
  midValue: 50,
  maxValue: 100,
};
const cleanup: (() => void)[] = [];

const frame = (id: string): Eu5Snapshot => ({
  descriptor: {
    id,
    game: "eu5",
    campaignId: "campaign",
    contentHash: id,
    date: "1360-01-01",
    dateSort: 13600101,
    gameVersion: "1.0",
    layoutKey: "same",
    world: { locationCount: 0, countryCount: 0, totalPopulation: 0 },
  },
  data: new Uint8Array([1, 2, 3]) as Eu5Snapshot["data"],
});

beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  const buffer = () => ({ ptr: () => 0, len: () => 0 });
  const change = () => ({ colorsChanged: false, flagsChanged: true });
  mocks.app = {
    get_countries: () => ({ countries: [] }),
    get_locations: () => ({ locations: [] }),
    location_arrays: buffer,
    location_color_data: buffer,
    location_flag_data: buffer,
    grouping_table: () => new Uint32Array(),
    map_names: vi.fn((all: boolean) => ({
      names: () => [{ text: all ? "all" : "selected", locationCount: 0, pieceCount: 0 }],
      locations: () => new Uint16Array(),
      edge_on_mixed_land: () => false,
      free: vi.fn(),
    })),
    paint_map_projection: vi.fn(() => ({
      colors: new Uint32Array([1]),
      flags: new Uint32Array([2]),
      groups: new Uint32Array([3]),
      change: { gradient, colorsChanged: true, flagsChanged: true },
      free: vi.fn(),
    })),
    map_state: () => ({ mapMode: "markets", selection: { isEmpty: true } }),
    clear_highlights: vi.fn(),
    handle_location_hover: vi.fn(),
    get_hover_data: vi.fn(),
    click: vi.fn(change),
    is_map_scoped: () => false,
    clear_focus_or_selection: vi.fn(change),
    change_area: vi.fn(change),
    paint: vi.fn(change),
    tone_markets: vi.fn(change),
    set_timeline_date: () => ({ colorsChanged: false, flagsChanged: false }),
  };
  mocks.map.syncSave.mockResolvedValue(undefined);
  mocks.map.syncMapData.mockResolvedValue(undefined);
  mocks.map.syncGroupingTable.mockResolvedValue(undefined);
  mocks.map.presentOverlay.mockResolvedValue(true);
});
afterEach(() => {
  for (const close of cleanup.splice(0)) close();
});

async function open() {
  const module = await import("./game-module");
  await module.initialize({} as MessagePort, "error");
  const save = (await module.loadSave(
    { save: { kind: "file", file: new File(["save"], "first.eu5") }, data: new Blob(), hold: true },
    {
      gameBundle: {
        selectVersion: async () => "1.0",
        fetch: async () => new Uint8Array(),
        fetchLocalization: async () => new Uint8Array(),
      },
    },
  ))!;
  await save.show();
  const channel = new MessageChannel();
  const stop = serveFrames(channel.port1, frame);
  save.connectMapFrames("test", channel.port2);
  cleanup.push(() => {
    save.connectMapFrames("test", null);
    stop();
  });
  const input = {
    hover: mocks.map.onLocationHoverUpdate.mock.calls[0][0] as (
      event: LocationHoverChangeEvent,
    ) => void,
    click: mocks.map.onLocationClickUpdate.mock.calls[0][0] as (
      event: LocationClickChangeEvent,
    ) => void,
    box: mocks.map.onBoxSelectCommit.mock.calls[0][0] as (event: BoxSelectCommitEvent) => void,
  };
  return { module, save, input };
}

it("paints a snapshot into the overlay and leaves the buffers of the save alone", async () => {
  const { save } = await open();
  mocks.map.syncMapData.mockClear();
  mocks.map.syncGroupingTable.mockClear();

  const reply = await save.presentOverlay("second", "control", 7);

  expect(reply).toMatchObject({ accepted: true, gradient, observation: { id: "second" } });
  expect(mocks.app.paint_map_projection).toHaveBeenCalledWith("control", new Uint8Array([1, 2, 3]));
  expect(mocks.map.presentOverlay).toHaveBeenCalledExactlyOnceWith({
    token: 7,
    colors: new Uint32Array([1]),
    flags: new Uint32Array([2]),
    groups: new Uint32Array([3]),
  });
  expect(mocks.map.syncMapData).not.toHaveBeenCalled();
  expect(mocks.map.syncGroupingTable).not.toHaveBeenCalled();
});

it("reports a frame that the map refused", async () => {
  const { save } = await open();
  mocks.map.presentOverlay.mockResolvedValueOnce(false);
  expect(await save.presentOverlay("second", "control", 3)).toMatchObject({ accepted: false });
});

it("keeps hover, click and box select away from the save during a preview", async () => {
  const { module, input } = await open();
  const onClick = vi.fn();
  module.setInputGate(onClick);
  // The gate clears the hover of the save once, so the tooltip does not stay.
  expect(mocks.app.handle_location_hover).not.toHaveBeenCalled();
  const clears = (mocks.app.clear_highlights as ReturnType<typeof vi.fn>).mock.calls.length;
  expect(clears).toBe(1);

  input.hover({ kind: "update", locationIdx: 5 });
  input.box({ locationIdxs: new Uint32Array([5]), operation: "replace" } as BoxSelectCommitEvent);
  const click = { kind: "update" as const, locationIdx: 5, modifiers: 0 };
  input.click(click);

  expect(mocks.app.handle_location_hover).not.toHaveBeenCalled();
  expect(mocks.app.change_area).not.toHaveBeenCalled();
  expect(mocks.app.click).not.toHaveBeenCalled();
  expect(onClick).toHaveBeenCalledExactlyOnceWith(click);

  module.setInputGate(null);
  input.click(click);
  expect(mocks.app.click).toHaveBeenCalledExactlyOnceWith("replace", 5);
  expect(onClick).toHaveBeenCalledOnce();
});

it("names the whole map for a recording, whatever the player filters meanwhile", async () => {
  const { save } = await open();
  const shown = () => mocks.map.syncMapData.mock.lastCall?.[0].names.names[0].text;
  await save.setRecording(true);
  expect(shown()).toBe("all");
  mocks.app.is_map_scoped = () => true;
  await save.clearFocusOrSelection();
  expect(shown()).toBe("all");
  await save.setRecording(false);
  expect(shown()).toBe("selected");
});

it("films to the end in the colors of a page that closes meanwhile", async () => {
  const { save } = await open();
  await save.setRecording(true);
  await save.toneMarkets(null);
  expect(mocks.app.tone_markets).not.toHaveBeenCalled();
  await save.setRecording(false);
  expect(mocks.app.tone_markets).toHaveBeenCalledOnce();
});

it("tells a click with Shift from one with Alt", async () => {
  const { input } = await open();
  for (const modifiers of [1, 4, 0]) input.click({ kind: "update", locationIdx: 4, modifiers });
  input.click({ kind: "clear" });
  expect(vi.mocked(mocks.app.click).mock.calls).toEqual([
    ["add", 4],
    ["remove", 4],
    ["replace", 4],
  ]);
  expect(mocks.app.clear_focus_or_selection).toHaveBeenCalledOnce();
});

it("numbers a change when the map makes it, and says what is at the pointer now", async () => {
  const { save, input } = await open();
  const replies: MapReply[] = [];
  const hovers = vi.fn();
  save.onReply((reply) => void replies.push(reply));
  save.onHoverDisplayUpdate(hovers);
  input.hover({ kind: "update", locationIdx: 5 });
  const drawn = Promise.withResolvers<void>();
  mocks.map.syncMapData.mockReturnValueOnce(drawn.promise);

  const painted = save.paint({ kind: "mode", mode: "markets" });
  input.click({ kind: "update", locationIdx: 4, modifiers: 0 });
  drawn.resolve();

  expect(replies).toMatchObject([{ order: 2, isPick: true }]);
  expect(await painted).toMatchObject({ order: 1, isPick: false });
  expect(hovers).toHaveBeenCalledTimes(3);
});

it("sends the map nothing for a day without a change, also under the pointer", async () => {
  const { save, input } = await open();
  input.hover({ kind: "update", locationIdx: 5 });
  mocks.map.syncMapData.mockClear();
  await save.setTimelineDate({ year: 1400, month: 1, day: 1 });
  expect(mocks.map.syncMapData).not.toHaveBeenCalled();
});
