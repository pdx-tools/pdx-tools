import { toast } from "@/lib/toast";
import { createWorkerQueue } from "@/lib/workerQueue";
import type { WorkerQueueOptions } from "@/lib/workerQueue";
import type * as Eu4Reader from "@/features/eu4/reader/module";
import type { KeptRead, ParseError } from "@/features/eu4/reader/module";
import type * as Eu5Reader from "@/features/eu5/workers/reader/module";
import type { CampaignGame, PlaythroughId, SaveIdentity } from "./types";

const options: WorkerQueueOptions = { idleMs: 10_000, timeoutMs: 60_000 };

/** Read campaign metadata independently of the analysis on screen. */
const readers = {
  eu4: createWorkerQueue<typeof Eu4Reader>(
    () => new Worker(new URL("../eu4/reader/worker.ts", import.meta.url), { type: "module" }),
    options,
  ),
  eu5: createWorkerQueue<typeof Eu5Reader>(
    () =>
      new Worker(new URL("../eu5/workers/reader/worker.ts", import.meta.url), { type: "module" }),
    options,
  ),
};

/** What a save says of its campaign, and the browser's own copy of it, if it keeps one. */
export type SaveRead = { identity: SaveIdentity; kept: File | null };

/** The file is no save, or not all of one. Any other failure to read can pass. */
export class SaveParseError extends Error {}

let saidFull = false;

/** Read a save. An EU4 save is kept too, or only one of the `wanted` campaign. */
export async function readSave(
  game: CampaignGame,
  file: File,
  wanted?: PlaythroughId,
): Promise<SaveRead> {
  const label = `the identity of ${file.name}`;
  if (game === "eu5") {
    const identity = await readers.eu5.run((api) => api.readIdentity(file), { label });
    return { identity, kept: null };
  }
  const read = await readers.eu4.run<KeptRead | ParseError>(
    (api) => api.readAndKeep(file, wanted),
    { label },
  );
  if ("parseError" in read) throw new SaveParseError(read.parseError);
  // The front page then expects to list it.
  if (read.kept) localStorage.kept = "1";
  if (read.full && !saidFull) {
    saidFull = true;
    toast.error("Not kept: browser storage is full");
  }
  return read;
}
