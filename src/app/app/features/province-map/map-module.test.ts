import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProvinceMapModule } from "./map-module";
import type { ProvinceMapRenderer } from "./map-module";

vi.mock("@/lib/fetch", () => ({
  fetchOk: vi.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(0) })),
}));

let frames: FrameRequestCallback[];

function renderer() {
  const frame = { due: true };
  const change = () => {
    frame.due = true;
  };
  return {
    province_under_cursor: vi.fn(() => 0),
    on_cursor_move: vi.fn(),
    on_mouse_button: vi.fn(),
    on_scroll: vi.fn(),
    on_key_down: vi.fn(),
    on_key_up: vi.fn(),
    tick: vi.fn(),
    resize: vi.fn(change),
    sync_location_array: vi.fn(change),
    sync_flag_array: vi.fn(change),
    frame_due: vi.fn(() => frame.due),
    request_frame: vi.fn(change),
    render: vi.fn(() => {
      frame.due = false;
    }),
    center_on_province: vi.fn(),
    queued_work: vi.fn(() => ({ wait: async () => {} })),
  } satisfies ProvinceMapRenderer;
}

async function nextFrame() {
  const frame = frames.shift();
  expect(frame).toBeDefined();
  await frame!(0);
}

async function openMap() {
  const map = renderer();
  const module = createProvinceMapModule({
    game: "Test",
    loadWasm: async () => {},
    initSurface: async () => ({}),
    createRenderer: () => map,
  });
  const callbacks = { onHover: vi.fn(), onClick: vi.fn(), onError: vi.fn() };
  await module.createMap(
    {
      canvas: {} as OffscreenCanvas,
      display: { width: 960, height: 640, scaleFactor: 2 },
      inputConfig: { buffer: new SharedArrayBuffer(64 + 32 * 32), capacity: 32 },
      mapUrl: "/map.zip",
      logLevel: "info",
    },
    callbacks,
  );
  return { map, module, callbacks };
}

beforeEach(() => {
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("province map frame loop", () => {
  it("draws once the locations arrive, then only when a frame is due", async () => {
    const { map, module } = await openMap();
    module.syncFlags(new Uint32Array([1]));
    module.centerOnProvince(5);
    await nextFrame();
    expect(map.render).not.toHaveBeenCalled();
    expect(map.sync_flag_array).not.toHaveBeenCalled();
    expect(map.center_on_province).not.toHaveBeenCalled();

    module.syncLocations(new Uint32Array([1]));
    module.syncFlags(new Uint32Array([2]));
    await nextFrame();
    expect(map.sync_flag_array).toHaveBeenCalledWith(new Uint32Array([2]));
    expect(map.center_on_province).toHaveBeenCalledWith(5);
    expect(map.render).toHaveBeenCalledOnce();

    await nextFrame();
    expect(map.render).toHaveBeenCalledOnce();
  });

  it("draws every frame in Firefox", async () => {
    vi.stubGlobal("navigator", {
      userAgent: "Mozilla/5.0 (rv:145.0) Gecko/20100101 Firefox/145.0",
    });
    const { map, module } = await openMap();
    module.syncLocations(new Uint32Array([1]));
    await nextFrame();
    await nextFrame();
    await nextFrame();
    expect(map.render).toHaveBeenCalledTimes(3);
  });

  it("stops and reports location data that the map rejects", async () => {
    const { map, module, callbacks } = await openMap();
    map.sync_location_array.mockImplementationOnce(() => {
      throw new Error("location data does not match the map");
    });
    module.syncLocations(new Uint32Array([1]));
    await nextFrame();
    expect(callbacks.onError).toHaveBeenCalledWith("location data does not match the map");
    expect(map.render).not.toHaveBeenCalled();
    expect(frames).toHaveLength(0);
  });

  it("keeps running after the map rejects flags", async () => {
    const { map, module } = await openMap();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    map.sync_flag_array.mockImplementationOnce(() => {
      throw new Error("flag data does not match the map");
    });
    module.syncLocations(new Uint32Array([1]));
    module.syncFlags(new Uint32Array([2]));
    await nextFrame();
    expect(consoleError).toHaveBeenCalledOnce();
    expect(frames).toHaveLength(1);

    // The rejected flags are dropped, and the next frame draws.
    await nextFrame();
    expect(map.sync_flag_array).toHaveBeenCalledOnce();
    expect(map.render).toHaveBeenCalledOnce();
    expect(frames).toHaveLength(1);
  });

  it("keeps drawing after failed frames and logs the failure once", async () => {
    const { map, module } = await openMap();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const lost = new Error("surface lost");
    map.render.mockImplementationOnce(() => {
      throw lost;
    });
    map.render.mockImplementationOnce(() => {
      throw lost;
    });
    module.syncLocations(new Uint32Array([1]));
    await nextFrame();
    await nextFrame();
    await nextFrame();
    await nextFrame();
    expect(map.render).toHaveBeenCalledTimes(3);
    expect(frames).toHaveLength(1);
    expect(consoleError).toHaveBeenCalledOnce();
    expect(consoleError).toHaveBeenCalledWith(expect.any(String), lost);
  });
});
