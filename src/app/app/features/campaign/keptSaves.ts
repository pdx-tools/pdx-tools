import { dayNumber, parseDate } from "@/features/timeline/date";
import type { HistorySignature } from "@/wasm/wasm_eu4";
import { toPlaythroughId } from "./types";
import type { PlaythroughId, SaveIdentity } from "./types";

/**
 * The browser's own copies of the local EU4 saves that it read, one file per
 * write of the game, in its private files:
 *
 *     kept/eu4/<playthrough ID, base64url>/<written>~<date>~<size>~<tag>~<country>~<file name>
 *
 * A copy never changes, and its name has all that a row, a mark or a list
 * needs. One whose size differs from its name was cut short, and is no copy.
 * What the analysis of a save found is beside its copy, in `<copy>.past-v1`.
 */
export type KeptSave = Readonly<{
  /** The name of the copy in the campaign's directory. */
  copyName: string;
  identity: SaveIdentity & { playthroughId: PlaythroughId };
  /** The player's country in the save. */
  tag: string;
  country: string;
  /** The copy, with the file name of the save and the time that the game wrote it. */
  file: File;
}>;

/** What the analysis of a save found that says where the save stands in its campaign. */
export type SavePast = Readonly<{
  /** The hash of the save's content, as an upload has it. */
  hash: string;
  history: HistorySignature;
}>;

/** What the name of a copy says. */
export type CopyName = Readonly<{
  /** When the game wrote the save, in ms since the epoch, or 0 when that is not known. */
  written: number;
  date: string;
  size: number;
  tag: string;
  country: string;
  name: string;
}>;

/** A `HistorySignature` of another version is in files of another name, and nothing reads those. */
const PAST = ".past-v1";

/** Text without what separates paths and the parts of a copy's name. */
const plain = (text: string) => text.replace(/[/\\~]/g, "_");

export function copyName(copy: CopyName): string {
  // The end of a long file name has its extension.
  const rest = [copy.tag, plain(copy.country).slice(0, 50), plain(copy.name).slice(-120)];
  return [copy.written, copy.date, copy.size, ...rest].join("~");
}

/** What a file in a campaign's directory is a copy of, or null for one that was cut short. */
export function parseCopyName(fileName: string, size: number): CopyName | null {
  const [written, date, bytes, tag, country, name] = fileName.split("~");
  if (name === undefined || Number(bytes) !== size) return null;
  return { written: Number(written), date, size, tag, country, name };
}

const directoryName = (id: PlaythroughId) =>
  id.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

/** The ID of a directory. Base64 pads the 32 bytes of an ID to 44 characters. */
const playthroughOf = (directory: string) =>
  toPlaythroughId(directory.replaceAll("-", "+").replaceAll("_", "/").padEnd(44, "="));

async function campaignsDirectory(create: boolean) {
  const root = await navigator.storage.getDirectory();
  return (await root.getDirectoryHandle("kept", { create })).getDirectoryHandle("eu4", { create });
}

/** One writer or removal of a campaign at a time, across tabs. */
const withCampaign = <T>(id: PlaythroughId, run: () => Promise<T>) =>
  navigator.locks.request(`kept ${id}`, run) as Promise<T>;

async function isCopyOf(handle: FileSystemFileHandle, bytes: Uint8Array): Promise<boolean> {
  const file = await handle.getFile();
  if (file.size !== bytes.length) return false;
  const kept = new Uint8Array(await file.arrayBuffer());
  return kept.every((byte, i) => byte === bytes[i]);
}

const asSave = (copy: File, { name, written }: CopyName) =>
  new File([copy], name, { lastModified: written });

/** Write a file in full, or leave none. Only a worker can. */
async function writeFile(
  directory: FileSystemDirectoryHandle,
  fileName: string,
  bytes: Uint8Array<ArrayBuffer>,
) {
  const handle = await directory.getFileHandle(fileName, { create: true });
  const access = await handle.createSyncAccessHandle();
  try {
    access.truncate(0);
    // Firefox writes what still fits, and says how much that was.
    if (access.write(bytes, { at: 0 }) < bytes.length)
      throw new DOMException("the storage is full", "QuotaExceededError");
    access.flush();
  } catch (error) {
    access.close();
    await directory.removeEntry(fileName);
    throw error;
  }
  access.close();
  return handle.getFile();
}

/**
 * Copy a save, unless this browser has a copy of it, and return the copy and
 * its name. Only a worker can call this. It throws a `QuotaExceededError` when the
 * storage is full.
 */
export async function keepCopy(
  id: PlaythroughId,
  copy: CopyName,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<Pick<KeptSave, "file" | "copyName">> {
  return withCampaign(id, async () => {
    const campaigns = await campaignsDirectory(true);
    const directory = await campaigns.getDirectoryHandle(directoryName(id), { create: true });
    // A file can have another name or time by now, as a rotated autosave or one that a program sent.
    for await (const entry of directory.values()) {
      if (entry.kind !== "file" || !entry.name.includes(`~${copy.date}~${copy.size}~`)) continue;
      if (await isCopyOf(entry, bytes)) {
        const file = await entry.getFile();
        const kept = parseCopyName(entry.name, file.size) ?? copy;
        return { file: asSave(file, kept), copyName: entry.name };
      }
    }
    const name = copyName(copy);
    return { file: asSave(await writeFile(directory, name, bytes), copy), copyName: name };
  });
}

/** Keep what the analysis of a save found beside its copy. Only a worker can call this. */
export async function keepPast(id: PlaythroughId, copyName: string, { hash, history }: SavePast) {
  await withCampaign(id, async () => {
    const campaigns = await campaignsDirectory(false);
    const directory = await campaigns.getDirectoryHandle(directoryName(id));
    const record = new Blob([`${hash}\n`, history]);
    await writeFile(directory, copyName + PAST, new Uint8Array(await record.arrayBuffer()));
  });
}

async function readPast(handle: FileSystemFileHandle | undefined): Promise<SavePast | null> {
  if (handle === undefined) return null;
  const bytes = new Uint8Array(await (await handle.getFile()).arrayBuffer());
  const end = bytes.indexOf("\n".charCodeAt(0));
  if (end < 0) return null;
  const hash = new TextDecoder().decode(bytes.subarray(0, end));
  return { hash, history: bytes.slice(end + 1) as HistorySignature };
}

/** The files of a campaign's directory, by name. */
async function filesOf(directory: FileSystemDirectoryHandle) {
  const files = new Map<string, FileSystemFileHandle>();
  for await (const handle of directory.values()) {
    if (handle.kind === "file") files.set(handle.name, handle);
  }
  return files;
}

async function copiesOf(
  id: PlaythroughId,
  files: ReadonlyMap<string, FileSystemFileHandle>,
): Promise<KeptSave[]> {
  const saves = await Promise.all(
    [...files].map(async ([copyName, handle]): Promise<KeptSave[]> => {
      if (copyName.endsWith(PAST)) return [];
      // One that did not fit is removed again.
      const file = await handle.getFile().catch(() => null);
      const copy = file && parseCopyName(copyName, file.size);
      const date = copy && parseDate(copy.date);
      if (!date) return [];
      const { tag, country } = copy;
      const identity = { playthroughId: id, date };
      return [{ copyName, identity, tag, country, file: asSave(file, copy) }];
    }),
  );
  return saves.flat();
}

/** The kept saves of a campaign, in no order, each with its past if analysis read it. */
export async function keptSaves(
  id: PlaythroughId,
): Promise<(KeptSave & { past: SavePast | null })[]> {
  try {
    const campaigns = await campaignsDirectory(false);
    const files = await filesOf(await campaigns.getDirectoryHandle(directoryName(id)));
    const saves = await copiesOf(id, files);
    return await Promise.all(
      saves.map(async (save) => ({
        ...save,
        // Without its past, the save is analyzed again.
        past: await readPast(files.get(save.copyName + PAST)).catch(() => null),
      })),
    );
  } catch {
    // Nothing of it was kept, or a browser without private files, such as a private window.
    return [];
  }
}

/** A campaign with at least one kept save. */
export type KeptCampaign = Readonly<{
  playthroughId: PlaythroughId;
  /** At least one, the save that the game wrote last first. */
  saves: readonly KeptSave[];
  /** The size of its copies, in bytes. */
  size: number;
}>;

/** The kept campaigns, the one that the game wrote last first. */
export async function keptCampaigns(): Promise<KeptCampaign[]> {
  let campaigns: FileSystemDirectoryHandle;
  try {
    campaigns = await campaignsDirectory(false);
  } catch {
    return [];
  }
  const kept: KeptCampaign[] = [];
  for await (const [name, directory] of campaigns.entries()) {
    const playthroughId = playthroughOf(name);
    if (directory.kind !== "directory" || playthroughId === null) continue;
    // A campaign that is being forgotten in another tab does not hide the others.
    const saves = await filesOf(directory)
      .then((files) => copiesOf(playthroughId, files))
      .catch(() => []);
    if (saves.length === 0) continue;
    saves.sort((a, b) => compareWritten(b, a));
    const size = saves.reduce((sum, { file }) => sum + file.size, 0);
    kept.push({ playthroughId, saves, size });
  }
  return kept.sort((a, b) => compareWritten(b.saves[0], a.saves[0]));
}

/** Delete the copies of a campaign, if it has any. A copy that is being written ends first. */
export async function forgetCampaign(id: PlaythroughId): Promise<void> {
  try {
    await withCampaign(id, async () => {
      const campaigns = await campaignsDirectory(false);
      await campaigns.removeEntry(directoryName(id), { recursive: true });
    });
  } catch (error) {
    // Another tab forgot it already.
    if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error;
  }
}

/** The order in which the game wrote saves. Of two writes at one time, the later date is last. */
export function compareWritten(
  a: { identity: Pick<SaveIdentity, "date">; file: File },
  b: { identity: Pick<SaveIdentity, "date">; file: File },
): number {
  return (
    a.file.lastModified - b.file.lastModified ||
    dayNumber(a.identity.date) - dayNumber(b.identity.date)
  );
}
