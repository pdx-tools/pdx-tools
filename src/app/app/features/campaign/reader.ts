import { createWorkerQueue } from "@/lib/workerQueue";
import type { WorkerQueueOptions } from "@/lib/workerQueue";
import type * as Eu4Reader from "@/features/eu4/reader/module";
import type * as Eu5Reader from "@/features/eu5/workers/reader/module";
import type * as Hoi4Reader from "@/features/hoi4/workers/reader/module";
import type * as Vic3Reader from "@/features/vic3/workers/reader/module";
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
  hoi4: createWorkerQueue<typeof Hoi4Reader>(
    () =>
      new Worker(new URL("../hoi4/workers/reader/worker.ts", import.meta.url), { type: "module" }),
    options,
  ),
  vic3: createWorkerQueue<typeof Vic3Reader>(
    () =>
      new Worker(new URL("../vic3/workers/reader/worker.ts", import.meta.url), { type: "module" }),
    options,
  ),
};

export function readSaveIdentity(game: CampaignGame, file: File): Promise<SaveIdentity> {
  const label = `the identity of ${file.name}`;
  switch (game) {
    case "eu4":
      return readers.eu4.run((api) => api.readIdentity(file), { label });
    case "eu5":
      return readers.eu5.run((api) => api.readIdentity(file), { label });
    case "vic3":
      return readers.vic3.run((api) => api.readIdentity(file), { label });
    case "hoi4":
      return readers.hoi4.run((api) => api.readIdentity(file), { label });
  }
}
