import { parseDate } from "@/features/timeline/date";
import { toPlaythroughId } from "@/features/campaign/types";
import type { SaveIdentity } from "@/features/campaign/types";
import { wasm } from "../worker/common";

export async function readIdentity(file: File): Promise<SaveIdentity> {
  const [data] = await Promise.all([
    file.arrayBuffer().then((x) => new Uint8Array(x)),
    wasm.initializeModule(),
  ]);
  const identity = wasm.module.read_save_identity(data);
  const date = parseDate(identity.date);
  if (date === null) throw new Error(`save date is not valid: ${identity.date}`);
  return { playthroughId: toPlaythroughId(identity.playthroughId), date };
}
