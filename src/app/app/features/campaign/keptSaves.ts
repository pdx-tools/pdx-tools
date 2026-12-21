import { dayNumber, parseDate } from "@/features/timeline/date";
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
 */
export type KeptSave = Readonly<{
  identity: SaveIdentity & { playthroughId: PlaythroughId };
  /** The player's country in the save. */
  tag: string;
  country: string;
  /** The copy, with the file name of the save and the time that the game wrote it. */
  file: File;
}>;

/** What the name of a copy says. */
export type CopyName = Readonly<{
  /** When the game wrote the save, in ms since the epoch. */
  written: number;
  date: string;
  size: number;
  tag: string;
  country: string;
  name: string;
}>;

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

/**
 * Copy a save, unless this browser has a copy of it, and return the copy. Only a worker can call this. It throws a `QuotaExceededError` when the
 * storage is full.
 */
export async function keepCopy(
  id: PlaythroughId,
  copy: CopyName,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<File> {
  return withCampaign(id, async () => {
    const campaigns = await campaignsDirectory(true);
    const directory = await campaigns.getDirectoryHandle(directoryName(id), { create: true });
    // A file can have another name or time by now, as a rotated autosave or one that a program sent.
    for await (const entry of directory.values()) {
      if (entry.kind !== "file" || !entry.name.includes(`~${copy.date}~${copy.size}~`)) continue;
      if (await isCopyOf(entry, bytes)) {
        const file = await entry.getFile();
        return asSave(file, parseCopyName(entry.name, file.size) ?? copy);
      }
    }
    const fileName = copyName(copy);
    const handle = await directory.getFileHandle(fileName, { create: true });
    const access = await handle.createSyncAccessHandle();
    try {
      access.truncate(0);
      access.write(bytes, { at: 0 });
      access.flush();
    } catch (error) {
      access.close();
      await directory.removeEntry(fileName);
      throw error;
    }
    access.close();
    return asSave(await handle.getFile(), copy);
  });
}

async function directoryCopies(
  id: PlaythroughId,
  directory: FileSystemDirectoryHandle,
): Promise<KeptSave[]> {
  const handles: FileSystemFileHandle[] = [];
  for await (const handle of directory.values()) {
    if (handle.kind === "file") handles.push(handle);
  }
  const saves = await Promise.all(
    handles.map(async (handle): Promise<KeptSave[]> => {
      const file = await handle.getFile();
      const copy = parseCopyName(handle.name, file.size);
      const date = copy && parseDate(copy.date);
      if (!date) return [];
      const { tag, country } = copy;
      return [{ identity: { playthroughId: id, date }, tag, country, file: asSave(file, copy) }];
    }),
  );
  return saves.flat();
}

/** The kept saves of a campaign, in no order. */
export async function keptSaves(id: PlaythroughId): Promise<KeptSave[]> {
  try {
    const campaigns = await campaignsDirectory(false);
    return await directoryCopies(id, await campaigns.getDirectoryHandle(directoryName(id)));
  } catch {
    // Nothing of it was kept, or a browser without private files, such as a private window.
    return [];
  }
}

/** A campaign with at least one kept save. */
export type KeptCampaign = Readonly<{
  playthroughId: PlaythroughId;
  /** The save that the game wrote last. */
  latest: KeptSave;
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
    const saves = await directoryCopies(playthroughId, directory);
    if (saves.length === 0) continue;
    const latest = saves.reduce((a, b) => (compareWritten(a, b) < 0 ? b : a));
    const size = saves.reduce((sum, { file }) => sum + file.size, 0);
    kept.push({ playthroughId, latest, size });
  }
  return kept.sort((a, b) => compareWritten(b.latest, a.latest));
}

/** Delete the copies of a campaign. A copy that is being written ends first. */
export async function forgetCampaign(id: PlaythroughId): Promise<void> {
  await withCampaign(id, async () => {
    const campaigns = await campaignsDirectory(false);
    await campaigns.removeEntry(directoryName(id), { recursive: true });
  });
}

/** The order in which the game wrote saves. Of two writes at one time, the later date is last. */
export function compareWritten(
  a: Pick<KeptSave, "identity" | "file">,
  b: Pick<KeptSave, "identity" | "file">,
): number {
  return (
    a.file.lastModified - b.file.lastModified ||
    dayNumber(a.identity.date) - dayNumber(b.identity.date)
  );
}
