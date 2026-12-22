import { parseDate } from "@/features/timeline/date";
import { toPlaythroughId } from "@/features/campaign/types";
import type { PlaythroughId, SaveIdentity } from "@/features/campaign/types";
import { keepCopy } from "@/features/campaign/keptSaves";
import type { KeptSave } from "@/features/campaign/keptSaves";
import { getErrorMessage } from "@/lib/getErrorMessage";
import type { HistorySignature } from "@/wasm/wasm_eu4";
import { wasm } from "../worker/common";

/** What a save says of its place in a campaign, and the copy that this browser keeps of it. */
export type KeptRead = {
  identity: SaveIdentity;
  /** The hash of its content, as an upload has it. */
  hash: string;
  history: HistorySignature;
  /** Null for a save that could not be copied. */
  kept: Pick<KeptSave, "file" | "copyName"> | null;
  /** The browser has no space for the copy. */
  full: boolean;
};

/** Why a file is no save, or not all of one. */
export type ParseError = { parseError: string };

export type ReadOptions = {
  /** The watch keeps the save, not the player. */
  byWatch: boolean;
  /** Read and keep only a save of this campaign. */
  wanted?: PlaythroughId;
};

/** Read a save once and keep a copy of it. Null for a save that is not wanted. */
export async function readAndKeep(
  file: File,
  { byWatch, wanted }: ReadOptions,
): Promise<KeptRead | ParseError | null> {
  await wasm.initializeModule();
  let save;
  try {
    save = wasm.module.read_local_save(file, wanted);
  } catch (error) {
    // Else the file could not be read, or the reader failed.
    if (error instanceof Error && error.name === "SaveParseError")
      return { parseError: getErrorMessage(error) };
    throw error;
  }
  if (save === undefined) return null;
  const { copy, history, ...read } = save;
  const { hash, tag, country } = read;
  const date = parseDate(read.date);
  const playthroughId = toPlaythroughId(read.playthroughId);
  if (date === null || playthroughId === null)
    return { parseError: `save date is not valid: ${read.date}` };

  const found = { identity: { playthroughId, date }, hash, history };
  const { lastModified: written, name } = file;
  try {
    const kept = await keepCopy(
      playthroughId,
      { written, date: read.date, hash, tag, country, name },
      history,
      copy,
      { byWatch },
    );
    return { ...found, kept, full: false };
  } catch (error) {
    // Otherwise a browser without private files, such as a private window.
    const full = error instanceof DOMException && error.name === "QuotaExceededError";
    return { ...found, kept: null, full };
  }
}
