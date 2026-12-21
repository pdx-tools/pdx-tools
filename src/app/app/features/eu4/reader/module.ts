import { parseDate } from "@/features/timeline/date";
import { toPlaythroughId } from "@/features/campaign/types";
import type { PlaythroughId, SaveIdentity } from "@/features/campaign/types";
import { keepCopy } from "@/features/campaign/keptSaves";
import { wasm } from "../worker/common";

/** The campaign and date of a save, and the copy that this browser keeps of it. */
export type KeptRead = {
  identity: SaveIdentity;
  /** Null for a save that is not of the wanted campaign, or that could not be copied. */
  kept: File | null;
  /** The browser has no space for the copy. */
  full: boolean;
};

/** Read a save and keep a copy of it, or only of a save of the `wanted` campaign. */
export async function readAndKeep(file: File, wanted?: PlaythroughId): Promise<KeptRead> {
  const [data] = await Promise.all([
    file.arrayBuffer().then((x) => new Uint8Array(x)),
    wasm.initializeModule(),
  ]);
  const { tag, country, ...read } = wasm.module.read_save_identity(data);
  const date = parseDate(read.date);
  if (date === null) throw new Error(`save date is not valid: ${read.date}`);
  const playthroughId = toPlaythroughId(read.playthroughId);
  const identity = { playthroughId, date };
  if (playthroughId === null || (wanted && playthroughId !== wanted))
    return { identity, kept: null, full: false };

  const { size, lastModified: written, name } = file;
  try {
    const copy = { written, date: read.date, size, tag, country, name };
    return { identity, kept: await keepCopy(playthroughId, copy, data), full: false };
  } catch (error) {
    // Otherwise a browser without private files, such as a private window.
    const full = error instanceof DOMException && error.name === "QuotaExceededError";
    return { identity, kept: null, full };
  }
}
