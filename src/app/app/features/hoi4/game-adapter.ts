import { proxy, wrap } from "comlink";
import { plateLayout } from "@/components/atlas/plateLayout";
import { startGameWorkers } from "@/features/map/gameWorkers";
import type { CanvasPoint } from "@/features/map/map-module";
import { isAbortError } from "@/lib/abortController";
import { captureException } from "@/lib/captureException";
import type { Hover } from "@/wasm/wasm_hoi4";
import type { WasmViewportInsets } from "@/wasm/wasm_pdx_map";
import type * as GameModule from "./workers/game/game-module";
import type { CaptionText } from "./workers/game/screenshotCaption";

export function startHoi4Workers() {
  const raw = new Worker(new URL("./workers/game/worker.ts", import.meta.url), { type: "module" });
  return startGameWorkers(raw, wrap<typeof GameModule>(raw));
}

type OpenedSave = NonNullable<Awaited<ReturnType<ReturnType<typeof startHoi4Workers>["open"]>>>;

/** An open save, with the map that shows it */
export type Hoi4Engine = Awaited<ReturnType<typeof createEngine>>;

export async function createEngine({ queries, map, release }: OpenedSave, isNewMap: boolean) {
  return {
    info: await queries.getInfo(),
    queries,
    show: async () => {
      await queries.show(isNewMap);
      // A press or a hover before this finds no land.
      map?.startHoverTracking();
    },
    release,
    onHover: (callback: (hover: Hover | null) => void) => void queries.onHover(proxy(callback)),
    onPress: (callback: (country: number, at: CanvasPoint) => void) =>
      void queries.onPress(proxy(callback)),
    map: map && {
      ...map,
      highlight: (row: number | null) => {
        queries.highlight(row).catch((error: unknown) => {
          if (!isAbortError(error)) captureException(error);
        });
      },
      screenshot: async (text: CaptionText, fullResolution: boolean) =>
        map.screenshot(await queries.drawScreenshotCaption(text, fullResolution), fullResolution),
      jumpToCity: (location: number, insets: WasmViewportInsets) =>
        map.jumpTo(async () => location, insets),
      frameWar: (row: number, insets: WasmViewportInsets) =>
        // A war over an ocean does not fit on a phone, and its middle can be the sea.
        map.frame(() => queries.getWarLand(row, plateLayout() === "phone"), insets),
      frameCountry: (row: number, insets: WasmViewportInsets) =>
        map.frame(() => queries.getCountryLand(row), insets),
    },
  };
}
