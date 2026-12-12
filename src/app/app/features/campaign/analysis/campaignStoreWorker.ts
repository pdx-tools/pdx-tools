import { campaignDir, gameDir } from "./campaignStore";
import type { KeptPoint, PersistReply, PersistRequest, RestoreReply } from "./campaignStore";
import { DATE_CONFLICT_ERROR, MEMORY_LIMIT_ERROR, SNAPSHOT_VERSION_ERROR } from "./session";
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

/** A point's record: the point, and the date by which a restore orders it. */
type KeptRecord = KeptPoint & { dateSort: number };

/** A point's record, or null when the file is not one, such as an index of an earlier layout. */
function keptRecord(id: string, bytes: Uint8Array | null): KeptRecord | null {
  try {
    const record = JSON.parse(new TextDecoder().decode(bytes ?? undefined)) as Partial<KeptRecord>;
    if (
      record.id !== id ||
      typeof record.name !== "string" ||
      record.watch === undefined ||
      typeof record.dateSort !== "number"
    )
      return null;
    return record as KeptRecord;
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
      const unreadable = async (id: string) => {
        const { snapshot, record } = filesOf(id);
        await remove(dir, record);
        await remove(dir, snapshot);
      };
      const records: KeptRecord[] = [];
      for (const name of names) {
        const id = decodeURIComponent(name.replace(/\.(gz|json)$/, ""));
        const { snapshot, record } = filesOf(id);
        // A snapshot whose record was never written, or a file of an earlier layout, goes.
        if (name !== record) {
          if (name !== snapshot || !names.includes(record)) await remove(dir, name);
          continue;
        }
        const kept = keptRecord(id, await readFile(dir, record));
        if (kept) records.push(kept);
        else await unreadable(id);
      }
      // The latest first: when the analysis bound stops the restore, the earliest wait on disk.
      records.sort((a, b) => b.dateSort - a.dateSort);
      for (const { dateSort: _, ...point } of records) {
        if (reply.full) break;
        const gz = await readFile(dir, filesOf(point.id).snapshot);
        // A snapshot that is missing or cut short.
        const data =
          gz &&
          (await gzip(gz, "decompress").catch((error: unknown) => {
            if (error instanceof TypeError) return null;
            throw error;
          }));
        if (!data) {
          await unreadable(point.id);
          continue;
        }
        try {
          const { descriptor } = store.append(generation, new Uint8Array(data), limitBytes);
          reply.points.push(point);
          reply.descriptors.push(descriptor as DescriptorOf<S>);
        } catch (error) {
          const name = error instanceof Error ? error.name : "";
          if (name === MEMORY_LIMIT_ERROR) reply.full = true;
          // Of another version, or of a date that another snapshot holds: it never appends.
          else if (name === SNAPSHOT_VERSION_ERROR || name === DATE_CONFLICT_ERROR)
            await unreadable(point.id);
          // Anything else, such as a trap in the analysis, fails the restore and deletes nothing.
          else throw error;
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
        let held;
        try {
          held = store.snapshot(point.id);
        } catch {
          continue;
        }
        const gz = new Uint8Array(await gzip(held.data, "compress"));
        const { snapshot, record } = filesOf(point.id);
        const kept: KeptRecord = { ...point, dateSort: held.descriptor.dateSort };
        try {
          if (gz.byteLength > room) throw new DOMException("No room", "QuotaExceededError");
          // The record last: it names a point whose snapshot is whole.
          await writeFile(dir, snapshot, gz);
          await writeFile(dir, record, new TextEncoder().encode(JSON.stringify(kept)));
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
