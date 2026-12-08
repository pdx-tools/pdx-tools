import { campaignDir, gameDir } from "./campaignStore";
import type { KeptPoint, PersistReply, PersistRequest, RestoreReply } from "./campaignStore";
import { MEMORY_LIMIT_ERROR, STALE_GENERATION_ERROR } from "./session";
import type { AnalysisStore, DescriptorOf, ResidentMemory } from "./session";

const notFound = (error: unknown) =>
  error instanceof DOMException && error.name === "NotFoundError";

async function readFile(dir: FileSystemDirectoryHandle, name: string) {
  try {
    const file = await (await dir.getFileHandle(name)).getFile();
    return new Uint8Array(await file.arrayBuffer());
  } catch (error) {
    if (notFound(error)) return null;
    throw error;
  }
}

/** Remove an entry, which may be gone already. */
async function remove(dir: FileSystemDirectoryHandle, name: string) {
  await dir.removeEntry(name, { recursive: true }).catch((error: unknown) => {
    if (!notFound(error)) throw error;
  });
}

/** The synchronous file access that only a worker has. */
type SyncAccessHandle = {
  truncate(size: number): void;
  write(bytes: Uint8Array, options: { at: number }): number;
  flush(): void;
  close(): void;
};

/** Write a whole file through a synchronous handle. */
async function writeFile(dir: FileSystemDirectoryHandle, name: string, bytes: Uint8Array) {
  const file = (await dir.getFileHandle(name, { create: true })) as FileSystemFileHandle & {
    createSyncAccessHandle(): Promise<SyncAccessHandle>;
  };
  const handle = await file.createSyncAccessHandle();
  try {
    handle.truncate(0);
    handle.write(bytes, { at: 0 });
    handle.flush();
  } finally {
    handle.close();
  }
}

const gzip = (bytes: Uint8Array<ArrayBuffer>, format: "compress" | "decompress") =>
  new Response(
    new Blob([bytes])
      .stream()
      .pipeThrough(
        format === "compress" ? new CompressionStream("gzip") : new DecompressionStream("gzip"),
      ),
  ).arrayBuffer();

/** The files of a point: its snapshot, then its record. */
const filesOf = (id: string) => {
  const name = encodeURIComponent(id);
  return { snapshot: `${name}.gz`, record: `${name}.json` };
};

/** A point's record, or null when the file is not one, such as an index of an earlier layout. */
function keptPoint(id: string, bytes: Uint8Array | null): KeptPoint | null {
  try {
    const point = JSON.parse(new TextDecoder().decode(bytes ?? undefined)) as Partial<KeptPoint>;
    if (point.id !== id || typeof point.name !== "string" || point.watch === undefined) return null;
    return point as KeptPoint;
  } catch {
    return null;
  }
}

/**
 * The kept points of a campaign in this browser's private files, two files
 * each. The analysis worker reads and writes them, since it holds the
 * figures. Each call holds the game's lock, so a restore can delete what it
 * cannot read, and a Forget removes the whole folder.
 */
export function campaignStoreApi<S extends AnalysisStore>(opened: Promise<S>, game: string) {
  const locked = <T>(run: () => Promise<T>): Promise<T> =>
    navigator.locks.request(`campaigns ${game}`, run);
  const folder = (campaignId: string, create: boolean) =>
    campaignDir(game, campaignId, create).catch((error: unknown) => {
      if (notFound(error)) return null;
      throw error;
    });

  const restore = (generation: number, campaignId: string, limitBytes: number) =>
    locked(async (): Promise<RestoreReply<DescriptorOf<S>> & { memory: ResidentMemory }> => {
      const store = await opened;
      const reply: RestoreReply<DescriptorOf<S>> = { points: [], descriptors: [], full: false };
      const dir = await folder(campaignId, false);
      if (!dir) return { ...reply, memory: store.memory() };
      const names: string[] = [];
      for await (const name of (dir as unknown as { keys(): AsyncIterable<string> }).keys())
        names.push(name);
      for (const name of names.sort()) {
        const id = decodeURIComponent(name.replace(/\.(gz|json)$/, ""));
        const { snapshot, record } = filesOf(id);
        // A snapshot whose record was never written, or a file of an earlier layout, goes.
        if (name !== record) {
          if (name !== snapshot || !names.includes(record)) await remove(dir, name);
          continue;
        }
        // The rest stay for a visit with more room.
        if (reply.full) continue;
        const point = keptPoint(id, await readFile(dir, record));
        const data = point && (await readFile(dir, snapshot));
        try {
          if (!point || !data) throw Error("Not a kept point");
          const bytes = new Uint8Array(await gzip(data, "decompress"));
          const { descriptor } = store.append(generation, bytes, limitBytes);
          reply.points.push(point);
          reply.descriptors.push(descriptor as DescriptorOf<S>);
        } catch (error) {
          const name = error instanceof Error ? error.name : "";
          if (name === STALE_GENERATION_ERROR) throw error;
          if (name === MEMORY_LIMIT_ERROR) reply.full = true;
          // Such as a snapshot of another version.
          else for (const file of [record, snapshot]) await remove(dir, file);
        }
      }
      return { ...reply, memory: store.memory() };
    });

  const persist = (campaignId: string, { points, removed }: PersistRequest) =>
    locked(async (): Promise<PersistReply> => {
      const store = await opened;
      const reply: PersistReply = { kept: [], full: false };
      // No folder until there is a point to keep.
      const dir = await folder(campaignId, points.length > 0);
      if (!dir) return reply;
      for (const id of removed) {
        const { snapshot, record } = filesOf(id);
        await remove(dir, record);
        await remove(dir, snapshot);
      }
      // The browser's quota, checked once: the first point that does not fit stops the rest.
      const estimate = await navigator.storage.estimate();
      let room = (estimate.quota ?? 0) - (estimate.usage ?? 0);
      for (const point of points) {
        let data;
        try {
          data = store.snapshot(point.id).data;
        } catch {
          continue;
        }
        const gz = new Uint8Array(await gzip(data, "compress"));
        const { snapshot, record } = filesOf(point.id);
        try {
          if (gz.byteLength > room) throw new DOMException("No room", "QuotaExceededError");
          // The record last: it names a point whose snapshot is whole.
          await writeFile(dir, snapshot, gz);
          await writeFile(dir, record, new TextEncoder().encode(JSON.stringify(point)));
        } catch (error) {
          if (!(error instanceof DOMException && error.name === "QuotaExceededError")) throw error;
          await remove(dir, snapshot);
          await remove(dir, record);
          reply.full = true;
          break;
        }
        room -= gz.byteLength;
        reply.kept.push(point.id);
      }
      return reply;
    });

  /** Remove everything this browser keeps of the campaign. */
  const forget = (campaignId: string) =>
    locked(async () => remove(await gameDir(game, true), encodeURIComponent(campaignId)));

  return { restore, persist, forget };
}

export type CampaignStoreApi = ReturnType<typeof campaignStoreApi>;
