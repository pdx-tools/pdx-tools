import { check } from "@/lib/isPresent";
import { toast } from "@/lib/toast";
import { createWorkerQueue } from "@/lib/workerQueue";
import type { WorkerQueue } from "@/lib/workerQueue";
import type * as Eu4Reader from "@/features/eu4/reader/module";
import type { KeptRead, ParseError, ReadOptions } from "@/features/eu4/reader/module";
import type * as Eu5Reader from "@/features/eu5/workers/reader/module";
import { analysisAdmission } from "./analysis/admission";
import { PARSE_TIMEOUT_MS } from "./analysis/importScheduler";
import type { CampaignGame, PlaythroughId } from "./types";

/** Reads campaign metadata independently of the analysis on screen. */
const eu5Reader = createWorkerQueue<typeof Eu5Reader>(
  () => new Worker(new URL("../eu5/workers/reader/worker.ts", import.meta.url), { type: "module" }),
  { idleMs: 10_000, timeoutMs: 60_000 },
);

/** More of them read a campaign little faster, and slow the save that opens. */
const EU4_READERS = 4;
type Reader = WorkerQueue<typeof Eu4Reader>;
/** Those that read nothing now. */
const idle: Reader[] = Array.from({ length: EU4_READERS }, () =>
  createWorkerQueue(
    () => new Worker(new URL("../eu4/reader/worker.ts", import.meta.url), { type: "module" }),
    { idleMs: 10_000, timeoutMs: PARSE_TIMEOUT_MS },
  ),
);
const waiting: { file: File; read: (reader: Reader) => Promise<void> }[] = [];

/** Read the files that wait, in order, each once it fits in memory. */
async function readWaiting(reader: Reader) {
  for (let next = waiting.shift(); next; next = waiting.shift()) {
    const release = await analysisAdmission().parser(readBytes(next.file));
    await next.read(reader);
    release();
  }
  idle.push(reader);
}

/**
 * An estimate of the memory that the read of a file takes. The game writes no
 * ZIP of 50 MB: a file of that size is text, which is not held in full.
 */
const readBytes = ({ size }: File) => 64 * 1024 ** 2 + (size > 50e6 ? 1.2 : 4) * size;

/** What a save says of its campaign, and the browser's own copy of it, if it keeps one. */
export type SaveRead = Pick<KeptRead, "identity" | "kept"> &
  Partial<Pick<KeptRead, "hash" | "history">>;

/** The file is no save, or not all of one. Any other failure to read can pass. */
export class SaveParseError extends Error {}

let saidFull = false;

async function readEu4(file: File, options: ReadOptions): Promise<KeptRead | null> {
  const read = await new Promise<KeptRead | ParseError | null>((resolve, reject) => {
    waiting.push({
      file,
      read: (reader) =>
        reader
          .run<KeptRead | ParseError | null>((api) => api.readAndKeep(file, options), {
            label: `the read of ${file.name}`,
          })
          .then(resolve, (error: unknown) => {
            // One that crashed is not fit for the next read.
            reader.terminate();
            reject(error);
          }),
    });
    const reader = idle.pop();
    if (reader) void readWaiting(reader);
  });
  if (read === null) return null;
  if ("parseError" in read) throw new SaveParseError(read.parseError);
  // The front page then expects to list it.
  if (read.kept) localStorage.kept = "1";
  if (read.full && !saidFull) {
    saidFull = true;
    toast.error("Not kept: browser storage is full");
  }
  return read;
}

/** Read a save that the player gave. An EU4 save is kept too. */
export async function readSave(game: CampaignGame, file: File): Promise<SaveRead> {
  if (game === "eu4") return check(await readEu4(file, { byWatch: false }));
  const label = `the identity of ${file.name}`;
  const identity = await eu5Reader.run((api) => api.readIdentity(file), { label });
  return { identity, kept: null };
}

/** Read and keep a save of the watched folder. Null for one that is not of the `wanted` campaign. */
export const collectSave = (file: File, wanted: PlaythroughId | undefined) =>
  readEu4(file, { byWatch: true, wanted });
