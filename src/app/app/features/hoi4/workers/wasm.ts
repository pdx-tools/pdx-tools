import { fetchOk } from "@/lib/fetch";
import init, * as wasm from "@/wasm/wasm_hoi4";
import wasmPath from "@/wasm/wasm_hoi4_bg.wasm?url";
import tokenPath from "../../../../../../assets/tokens/hoi4.bin?url";

/** The module, once it can read binary saves */
export const wasmReady = Promise.all([
  init({ module_or_path: wasmPath }),
  fetchOk(tokenPath).then((x) => x.arrayBuffer()),
]).then(([{ memory }, tokens]) => {
  wasm.set_tokens(new Uint8Array(tokens));
  return { memory };
});
