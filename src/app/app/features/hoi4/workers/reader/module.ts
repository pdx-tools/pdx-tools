import { read_identity } from "@/wasm/wasm_hoi4";
import { toPlaythroughId } from "@/features/campaign/types";
import type { SaveIdentity } from "@/features/campaign/types";
import { wasmReady } from "../wasm";

export async function readIdentity(file: File): Promise<SaveIdentity> {
  await wasmReady;
  const { campaignId, date } = read_identity(file);
  return { playthroughId: toPlaythroughId(campaignId ?? ""), date };
}
