import { glContextOptions } from "@pdx.tools/map";
import mapVertex from "@pdx.tools/map/map.vert?url";
import mapFragment from "@pdx.tools/map/map.frag?url";
import xbrVertex from "@pdx.tools/map/xbr.vert?url";
import xbrFragment from "@pdx.tools/map/xbr.frag?url";

export const shaderUrls = () => ({
  map: {
    vertex: mapVertex,
    fragment: mapFragment,
  },
  xbr: {
    vertex: xbrVertex,
    fragment: xbrFragment,
  },
});

const ASSETS = "../../../../../../../assets/game/eu4";
const releaseFiles = import.meta.glob<true, string, string>(
  [
    "../../../../../../../assets/game/eu4/1.*/data.bin",
    "../../../../../../../assets/game/eu4/1.*/map/*.webp",
    "../../../../../../../assets/game/eu4/1.*/map/color-*.bin",
    // The map loads only their rock and green tiles
    "!**/map/{atlas0,atlas_normal0}.webp",
  ],
  { query: "?url", eager: true, import: "default" },
);

/** The URLs of the assets that show a save, by the release that wasm finds for it. */
export function releaseUrls(release: string) {
  const file = (path: string) => {
    const url = releaseFiles[`${ASSETS}/${release}/${path}`];
    if (!url) throw new Error(`The compiled EU4 ${release} assets lack ${path}`);
    return url;
  };
  return {
    data: file("data.bin"),
    provinces1: file("map/provinces-1.webp"),
    provinces2: file("map/provinces-2.webp"),
    terrain1: file("map/terrain-1.webp"),
    terrain2: file("map/terrain-2.webp"),
    colorMap: file("map/colormap_summer.webp"),
    sea: file("map/colormap_water.webp"),
    normal: file("map/world_normal.webp"),
    rivers1: file("map/rivers-1.webp"),
    rivers2: file("map/rivers-2.webp"),
    stripes: file("map/occupation.webp"),
    water: file("map/noise-2d.webp"),
    surfaceRock: file("map/atlas0_rock.webp"),
    surfaceGreen: file("map/atlas0_green.webp"),
    surfaceNormalRock: file("map/atlas_normal0_rock.webp"),
    surfaceNormalGreen: file("map/atlas_normal0_green.webp"),
    heightmap: file("map/heightmap.webp"),
    provincesUniqueColor: file("map/color-order.bin"),
    provincesUniqueIndex: file("map/color-index.bin"),
  };
}

export function glContext(
  canvas: HTMLCanvasElement,
  options?: WebGLContextAttributes,
): WebGL2RenderingContext | null {
  const arg = { ...glContextOptions(), ...options };
  return canvas.getContext("webgl2", arg);
}

type Webgl2Capabilities = { maxTextureSize: number; performanceCaveat: boolean };
let capabilities: Webgl2Capabilities | null | undefined;

/** Find what the GPU can do for the map. Returns null without WebGL2. */
export function webgl2Capabilities(): Webgl2Capabilities | null {
  if (capabilities !== undefined) {
    return capabilities;
  }

  const fast = glContext(document.createElement("canvas"), { failIfMajorPerformanceCaveat: true });
  const gl = fast ?? glContext(document.createElement("canvas"));
  capabilities = gl && {
    maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    performanceCaveat: !fast,
  };
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  return capabilities;
}
