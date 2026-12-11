import { timeAsync } from "@/lib/timeit";
import { UnsupportedEnvironmentError } from "@/lib/unsupportedEnvironment";
import type * as MapWasm from "@/wasm/wasm_eu5_map";
import webGpuPath from "@/wasm/wasm_eu5_map_bg.wasm?url";
import webGlPath from "@/wasm/wasm_eu5_map_webgl_bg.wasm?url";

/** The Wasm of the map, built for the graphics API that this browser draws with. */
export async function loadMapWasm() {
  const webGpu = await drawsWithWebGpu();
  const [module, path] = await (webGpu
    ? import("@/wasm/wasm_eu5_map").then((x) => [x, webGpuPath] as const)
    : import("@/wasm/wasm_eu5_map_webgl").then(
        // The same code, but TypeScript takes its classes for others.
        (x) => [x as unknown as typeof MapWasm, webGlPath] as const,
      ));

  const { memory } = await timeAsync(
    `Load EU5 Map Wasm module (${webGpu ? "WebGPU" : "WebGL2"})`,
    () => module.default({ module_or_path: path }),
  );
  return { module, memory };
}

async function drawsWithWebGpu() {
  // Firefox's WebGPU can flicker, and stalls the map when the window resizes.
  if (navigator.userAgent.includes("Firefox") && hasWebGl2()) return false;
  const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
  if (adapter) return true;
  if (hasWebGl2()) return false;
  throw new UnsupportedEnvironmentError("This browser has neither WebGPU nor WebGL2");
}

function hasWebGl2() {
  return new OffscreenCanvas(1, 1).getContext("webgl2") !== null;
}
