import { createWorkerQueue } from "@/lib/workerQueue";
import type { WorkerQueueOptions } from "@/lib/workerQueue";
import type * as Eu4Reader from "@/features/eu4/reader/module";
import type * as Eu5Reader from "@/features/eu5/workers/reader/module";
import type { CampaignGame, SaveIdentity } from "./types";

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

/** Read which save of which campaign a file is. An EU4 save is kept too. */
export async function readSaveIdentity(game: CampaignGame, file: File): Promise<SaveIdentity> {
  const label = `the identity of ${file.name}`;
  switch (game) {
    case "eu4":
      return (await readers.eu4.run((api) => api.readAndKeep(file), { label })).identity;
    case "eu5":
      return readers.eu5.run((api) => api.readIdentity(file), { label });
  }
}
