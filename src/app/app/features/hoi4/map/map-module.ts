import init, {
  ProvinceMapSurface,
  create_hoi4_map,
  setup_hoi4_map_wasm,
} from "../../../wasm/wasm_hoi4_map";
import type { LogLevel } from "../../../wasm/wasm_hoi4_map";
import wasmPath from "../../../wasm/wasm_hoi4_map_bg.wasm?url";
import { createProvinceMapModule } from "@/features/province-map/map-module";

export const { createMap, syncLocations, syncFlags, centerOnProvince } = createProvinceMapModule({
  game: "HOI4",
  loadWasm: async (logLevel: LogLevel) => {
    await init({ module_or_path: wasmPath });
    setup_hoi4_map_wasm(logLevel);
  },
  initSurface: (canvas, display) => ProvinceMapSurface.init(canvas, display),
  createRenderer: create_hoi4_map,
});
