import { afterEach, expect, test, vi } from "vitest";
import { UnsupportedEnvironmentError } from "@/lib/unsupportedEnvironment";
import { loadMapWasm } from "./map-wasm";

vi.mock("@/wasm/wasm_eu5_map", () => ({ default: async () => ({}), api: "WebGPU" }));
vi.mock("@/wasm/wasm_eu5_map_webgl", () => ({ default: async () => ({}), api: "WebGL2" }));
vi.mock("@/wasm/wasm_eu5_map_bg.wasm?url", () => ({ default: "" }));
vi.mock("@/wasm/wasm_eu5_map_webgl_bg.wasm?url", () => ({ default: "" }));
vi.mock("@/lib/log", () => ({ log: vi.fn() }));

afterEach(() => void vi.unstubAllGlobals());

const CHROME = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML) Chrome/150.0.0.0";
const FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:155.0) Gecko/20100101 Firefox/155.0";
function stubBrowser(navigator: object, webGl2: boolean) {
  vi.stubGlobal("navigator", navigator);
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      getContext = (kind: string) => (kind === "webgl2" && webGl2 ? {} : null);
    },
  );
}

const gpu = (adapter: object | null) => ({ requestAdapter: async () => adapter });

test.each([
  ["a browser with WebGPU", { userAgent: CHROME, gpu: gpu({}) }, true, "WebGPU"],
  ["a browser without WebGPU", { userAgent: CHROME }, true, "WebGL2"],
  ["a browser with WebGPU but no adapter", { userAgent: CHROME, gpu: gpu(null) }, true, "WebGL2"],
  ["Firefox", { userAgent: FIREFOX, gpu: gpu({}) }, true, "WebGL2"],
  ["Firefox without WebGL2", { userAgent: FIREFOX, gpu: gpu({}) }, false, "WebGPU"],
])("the graphics API of %s", async (_browser, navigator, webGl2, api) => {
  stubBrowser(navigator, webGl2);
  const { module } = await loadMapWasm();
  expect(module).toHaveProperty("api", api);
});

test("a browser with no graphics API is unsupported", async () => {
  stubBrowser({ userAgent: CHROME, gpu: gpu(null) }, false);
  await expect(loadMapWasm()).rejects.toThrow(UnsupportedEnvironmentError);
});
