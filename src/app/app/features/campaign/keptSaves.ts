import { dayNumber, parseDate } from "@/features/timeline/date";
import type { HistorySignature } from "@/wasm/wasm_eu4";
import { toPlaythroughId } from "./types";
import type { PlaythroughId, SaveIdentity } from "./types";

/**
 * The browser's own copies of the local EU4 saves that it read, one file per
 * save, in its private files:
 *
 *     kept/eu4/<playthrough ID>/<written>~<date>~<hash>~<history size>~<size>~<tag>~<country>~<file name>
 *
 * A file has the history of the save, then the save with Zstd compression. It
 * never changes, and its name has all that a row, a mark or a list needs. One
 * whose size differs from its name was cut short, and is no copy. An empty file
 * with the name of a copy and `.watch` marks one that the watch kept by itself,
 * until the player gives or uploads the save.
 */
export type KeptSave = Readonly<{
  /** The name of the copy in the campaign's directory. */
  copyName: string;
  identity: SaveIdentity & { playthroughId: PlaythroughId };
  /** The hash of the save's content, as an upload has it. */
  hash: string;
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
  hash: string;
  historySize: number;
  /** The size of the whole file. */
  size: number;
  tag: string;
  country: string;
  name: string;
}>;

/** Text without what separates paths and the parts of a copy's name. */
const plain = (text: string) => text.replace(/[/\\~]/g, "_");

/** A playthrough ID or a hash, which are 32 bytes in Base64, as part of a file name. */
const toBase64Url = (id: string) =>
  id.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const fromBase64Url = (part: string) =>
  part.replaceAll("-", "+").replaceAll("_", "/").padEnd(44, "=");

export function copyName(copy: CopyName): string {
  const { written, date, hash, historySize, size, tag, country, name } = copy;
  const read = [written, date, toBase64Url(hash), historySize, size, tag];
  // The end of a long file name has its extension.
  return [...read, plain(country).slice(0, 40), plain(name).slice(-80)].join("~");
}

const markOf = (copyName: string) => `${copyName}.watch`;

/** What a file in a campaign's directory is a copy of, or null for one that was cut short. */
export function parseCopyName(fileName: string, fileSize: number): CopyName | null {
  const [written, date, hash, historySize, size, tag, country, name] = fileName.split("~");
  if (name === undefined || Number(size) !== fileSize) return null;
  return {
    written: Number(written),
    date,
    hash: fromBase64Url(hash),
    historySize: Number(historySize),
    size: fileSize,
    tag,
    country,
    name,
  };
}

async function campaignsDirectory(create: boolean) {
  const root = await navigator.storage.getDirectory();
  return (await root.getDirectoryHandle("kept", { create })).getDirectoryHandle("eu4", { create });
}

/** One writer or removal of a campaign at a time, across tabs. */
const withCampaign = <T>(id: PlaythroughId, run: () => Promise<T>) =>
  navigator.locks.request(`kept ${id}`, run) as Promise<T>;

const asSave = (file: File, { historySize, name, written }: CopyName) =>
  new File([file.slice(historySize)], name, { lastModified: written });

/** Write a file in full, or leave none. Only a worker can. */
async function writeFile(
  directory: FileSystemDirectoryHandle,
  fileName: string,
  parts: readonly Uint8Array<ArrayBuffer>[],
) {
  const handle = await directory.getFileHandle(fileName, { create: true });
  const access = await handle.createSyncAccessHandle();
  try {
    access.truncate(0);
    let at = 0;
    for (const part of parts) {
      const written = access.write(part, { at });
      // Firefox writes what still fits, and says how much that was.
      if (written < part.length)
        throw new DOMException("the storage is full", "QuotaExceededError");
      at += written;
    }
    access.flush();
  } catch (error) {
    access.close();
    await directory.removeEntry(fileName);
    throw error;
  }
  access.close();
}

/**
 * Keep a save, unless this browser has a copy of it, and return the copy and
 * its name. Only a worker can call this. It throws a `QuotaExceededError` when
 * the storage is full.
 */
export async function keepCopy(
  id: PlaythroughId,
  save: Omit<CopyName, "historySize" | "size">,
  history: HistorySignature,
  bytes: Uint8Array<ArrayBuffer>,
  { byWatch }: { byWatch: boolean },
): Promise<Pick<KeptSave, "file" | "copyName">> {
  return withCampaign(id, async () => {
    const campaigns = await campaignsDirectory(true);
    const directory = await campaigns.getDirectoryHandle(toBase64Url(id), { create: true });
    const historySize = history.length;
    let copy: CopyName = { ...save, historySize, size: historySize + bytes.length };
    let known = false;
    for (const handle of await filesOf(directory)) {
      if (!handle.name.includes(`~${toBase64Url(save.hash)}~`)) continue;
      const kept = parseCopyName(handle.name, (await handle.getFile()).size);
      if (kept === null) continue;
      known = true;
      copy = kept;
    }
    const name = copyName(copy);
    if (!known) await writeFile(directory, name, [history, bytes]);
    if (!byWatch) await unmark(directory, [name]);
    else if (!known) await directory.getFileHandle(markOf(name), { create: true });
    const file = await (await directory.getFileHandle(name)).getFile();
    return { file: asSave(file, copy), copyName: name };
  });
}

/** The player gave or uploads these copies, so they stay. */
export const keepForever = (id: PlaythroughId, copyNames: readonly string[]) =>
  withCampaign(id, async () => {
    const campaigns = await campaignsDirectory(false);
    await unmark(await campaigns.getDirectoryHandle(toBase64Url(id)), copyNames);
  });

async function unmark(directory: FileSystemDirectoryHandle, copyNames: readonly string[]) {
  // Most have no mark.
  await Promise.allSettled(copyNames.map((name) => directory.removeEntry(markOf(name))));
}

async function filesOf(directory: FileSystemDirectoryHandle) {
  const files: FileSystemFileHandle[] = [];
  for await (const handle of directory.values()) {
    if (handle.kind === "file") files.push(handle);
  }
  return files;
}

async function copiesOf(id: PlaythroughId, directory: FileSystemDirectoryHandle) {
  const saves = await Promise.all(
    (await filesOf(directory)).map(async (handle) => {
      const copyName = handle.name;
      // One that did not fit is removed again.
      const file = await handle.getFile().catch(() => null);
      const copy = file && parseCopyName(copyName, file.size);
      const date = copy && parseDate(copy.date);
      if (!date) return [];
      const { hash, tag, country, historySize } = copy;
      const identity = { playthroughId: id, date };
      const save: KeptSave = { copyName, identity, hash, tag, country, file: asSave(file, copy) };
      return [{ save, history: file.slice(0, historySize) }];
    }),
  );
  return saves.flat();
}

/** The kept saves of a campaign, in no order, each with its history. */
export async function keptSaves(
  id: PlaythroughId,
): Promise<(KeptSave & { history: HistorySignature })[]> {
  try {
    const campaigns = await campaignsDirectory(false);
    const saves = await copiesOf(id, await campaigns.getDirectoryHandle(toBase64Url(id)));
    const read = saves.map(async ({ save, history }) => ({
      ...save,
      history: new Uint8Array(await history.arrayBuffer()) as HistorySignature,
    }));
    // The watch of another tab can have deleted one.
    return (await Promise.allSettled(read)).flatMap((x) =>
      x.status === "fulfilled" ? [x.value] : [],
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
    const playthroughId = toPlaythroughId(fromBase64Url(name));
    if (directory.kind !== "directory" || playthroughId === null) continue;
    // A campaign that is being forgotten in another tab does not hide the others.
    const saves = await copiesOf(playthroughId, directory)
      .then((copies) => copies.map((x) => x.save))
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
      await campaigns.removeEntry(toBase64Url(id), { recursive: true });
    });
  } catch (error) {
    // Another tab forgot it already.
    if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error;
  }
}

const openLock = (id: PlaythroughId) => `open ${id}`;

/** Other tabs delete no copy of a campaign that this one has open, until the result is called. */
export function holdCopies(id: PlaythroughId): () => void {
  const { promise, resolve } = Promise.withResolvers<void>();
  void navigator.locks.request(openLock(id), { mode: "shared" }, () => promise);
  return resolve;
}

/**
 * Delete some of the copies that the watch kept of the open campaign. `choose`
 * gets their names. False when that is null, or when another tab has the
 * campaign open. A campaign without copies has nothing to delete.
 */
export const thinCopies = (
  id: PlaythroughId,
  choose: (watched: ReadonlySet<string>) => readonly string[] | null,
): Promise<boolean> =>
  withCampaign(id, async () => {
    const { held = [] } = await navigator.locks.query();
    if (held.filter((lock) => lock.name === openLock(id)).length > 1) return false;
    const directory = await campaignsDirectory(false)
      .then((campaigns) => campaigns.getDirectoryHandle(toBase64Url(id)))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "NotFoundError") return null;
        throw error;
      });
    if (directory === null) return true;
    const names = new Set((await filesOf(directory)).map((x) => x.name));
    const chosen = choose(new Set([...names].filter((name) => names.has(markOf(name)))));
    for (const name of chosen ?? []) {
      await directory.removeEntry(name);
      await directory.removeEntry(markOf(name));
    }
    return chosen !== null;
  });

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
