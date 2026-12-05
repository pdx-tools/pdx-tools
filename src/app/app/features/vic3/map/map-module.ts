import init, {
  ProvinceMapSurface,
  create_vic3_map,
  setup_vic3_map_wasm,
} from "../../../wasm/wasm_vic3_map";
import type { LogLevel } from "../../../wasm/wasm_vic3_map";
import wasmPath from "../../../wasm/wasm_vic3_map_bg.wasm?url";
import { createProvinceMapModule } from "@/features/province-map/map-module";

export const { createMap, syncLocations, syncFlags, centerOnProvince } = createProvinceMapModule({
  game: "Vic3",
  loadWasm: async (logLevel: LogLevel) => {
    await init({ module_or_path: wasmPath });
    setup_vic3_map_wasm(logLevel);
  },
  initSurface: (canvas, display) => ProvinceMapSurface.init(canvas, display),
  createRenderer: create_vic3_map,
});
