import { fetchOk } from "@/lib/fetch";
import init, * as wasm_vic3 from "@/wasm/wasm_vic3";
import wasmPath from "@/wasm/wasm_vic3_bg.wasm?url";
import tokenPath from "../../../../../../assets/tokens/vic3.bin?url";

/** Set once, before the first save. Every save can have binary tokens. */
export const vic3Wasm = Promise.all([
  init({ module_or_path: wasmPath }),
  fetchOk(tokenPath).then((x) => x.arrayBuffer()),
]).then(([, tokens]) => {
  wasm_vic3.set_tokens(new Uint8Array(tokens));
  return wasm_vic3;
});
// A failure is thrown where the Wasm is awaited.
vic3Wasm.catch(() => {});
