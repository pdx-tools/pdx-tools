import { proxy, wrap } from "comlink";
import { startGameWorkers } from "@/features/map/gameWorkers";
import type { WasmViewportInsets } from "@/wasm/wasm_pdx_map";
import { readYears } from "./figures";
import type { Years } from "./figures";
import type { Vic3MapSubject } from "./types";
import type * as GameModule from "./workers/game/game-module";
import type { PointerListener } from "./workers/game/game-module";

export function startVic3Workers() {
  const raw = new Worker(new URL("./workers/game/worker.ts", import.meta.url), { type: "module" });
  return startGameWorkers(raw, wrap<typeof GameModule>(raw));
}

type OpenedSave = NonNullable<Awaited<ReturnType<ReturnType<typeof startVic3Workers>["open"]>>>;
export type LoadedSave = Awaited<ReturnType<typeof readOpened>>;

export async function readOpened({ queries, map, release }: OpenedSave) {
  const save = await queries.read();
  let years: Promise<Years> | null = null;
  return {
    save,
    /** Asked for once, for the table, the chart and the file */
    readYears: () => (years ??= readYears(save, (days) => queries.getFigures(days))),
    queries,
    map: map && {
      ...map,
      frameSubject: (subject: Vic3MapSubject, insets: WasmViewportInsets) =>
        map.frame(() => queries.getFocus(subject), insets),
    },
    onPointer: (listener: PointerListener) => void queries.onPointer(proxy(listener)),
    release,
  };
}
