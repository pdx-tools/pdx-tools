import { toPlaythroughId } from "@/features/campaign/types";
import type { SaveIdentity } from "@/features/campaign/types";
import { parseDate } from "@/lib/gameDate";
import { check } from "@/lib/isPresent";
import { vic3Wasm } from "../wasm";

/** Read only the parts of the save that hold its metadata. */
export async function readIdentity(file: File): Promise<SaveIdentity> {
  const { date, playthroughId } = (await vic3Wasm).read_save_identity(file);
  return {
    playthroughId: toPlaythroughId(playthroughId),
    date: check(parseDate(date), "The save has no date"),
  };
}
