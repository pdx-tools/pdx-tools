import init, { failed_field } from "@/wasm/wasm_eu4_diagnostics";
import wasmPath from "@/wasm/wasm_eu4_diagnostics_bg.wasm?url";
import tokenPath from "../../../../../../assets/tokens/eu4.bin?url";
import { fetchOk } from "@/lib/fetch";

export async function failedField(save: Uint8Array) {
  const [tokens] = await Promise.all([
    fetchOk(tokenPath).then((x) => x.arrayBuffer()),
    init({ module_or_path: wasmPath }),
  ]);
  return failed_field(save, new Uint8Array(tokens));
}
