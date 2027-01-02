import { formatIsoDate, parseDate, sameDate } from "@/lib/gameDate";
import { localSaveRegistry } from "./localSaves";
import { sameFileVersion, toPlaythroughId } from "./types";
import type { OpenSave, PlaythroughId, SaveIdentity } from "./types";

/**
 * The EU4 saves that the player opened, copied unchanged to this browser's
 * private files. Each is `kept-eu4/<campaign>/<file time>,<date>,<country>,<file name>`,
 * so a list of campaigns parses no save.
 */
export type KeptSave = Readonly<{
  /** Stable across listings: the path of the copy. */
  id: string;
  file: File;
  identity: SaveIdentity & { playthroughId: PlaythroughId };
  /** The player's country, by name, as the save shows it. */
  country: string;
}>;

/** During a write, Chrome also lists the unfinished file, with `.crswap` after the name. */
const NAME = /^(\d+),([\d-]+),([^,]*),(.+)(?<!\.crswap)$/;

/** The game's saves are ZIP files of a few MB. An uncompressed debug save would fill the storage. */
const MAX_BYTES = 50 * 1024 * 1024;

const earlier = new WeakSet<File>();

/** True for a copy made before this page loaded. */
export const isFromEarlierPage = (file: File) => earlier.has(file);

async function keptDir(create: boolean) {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle("kept-eu4", { create });
}

/** The kept saves of a campaign, newest first by the time that the game wrote them. */
async function readCampaign(dir: FileSystemDirectoryHandle): Promise<KeptSave[]> {
  const playthroughId = toPlaythroughId(decodeURIComponent(dir.name))!;
  const handles: FileSystemFileHandle[] = [];
  for await (const handle of dir.values()) if (handle.kind === "file") handles.push(handle);
  const saves = await Promise.all(
    handles.map(async (handle): Promise<KeptSave[]> => {
      const [, written, isoDate, country, name] = NAME.exec(handle.name) ?? [];
      const date = parseDate(isoDate ?? "");
      if (date === null) return [];
      const copy = await handle.getFile();
      // A write lands when its stream closes, so an unfinished copy is empty.
      if (copy.size === 0) return [];
      // The time of the game's file, which tells the newest save and starts a folder watch.
      const file = new File([copy], name, { lastModified: Number(written) });
      if (copy.lastModified < performance.timeOrigin) earlier.add(file);
      return [
        {
          id: `${dir.name}/${handle.name}`,
          file,
          identity: { playthroughId, date },
          country: decodeURIComponent(country),
        },
      ];
    }),
  );
  return saves.flat().sort((a, b) => b.file.lastModified - a.file.lastModified);
}

async function keptSaves(playthroughId: PlaythroughId): Promise<KeptSave[]> {
  let dir: FileSystemDirectoryHandle;
  try {
    dir = await (await keptDir(false)).getDirectoryHandle(encodeURIComponent(playthroughId));
  } catch {
    // None yet, or a browser without private files, such as a private window.
    return [];
  }
  return readCampaign(dir);
}

/** The kept campaigns, newest first. Each lists its newest save first. */
export async function keptCampaigns(): Promise<KeptSave[][]> {
  // A save that was closed at once can still be on its way into the list.
  await syncing.catch(() => {});
  let dir: FileSystemDirectoryHandle;
  try {
    dir = await keptDir(false);
  } catch {
    // As in `keptSaves`.
    return [];
  }
  const reads: Promise<KeptSave[]>[] = [];
  for await (const handle of dir.values())
    if (handle.kind === "directory") reads.push(readCampaign(handle));
  return (await Promise.all(reads))
    .filter((saves) => saves.length > 0)
    .sort(([a], [b]) => b.file.lastModified - a.file.lastModified);
}

/** Copy a save, unless `kept`, the kept saves of its campaign, has it. */
async function keepSave(
  identity: KeptSave["identity"],
  country: string,
  { ref, fileVersion }: Extract<OpenSave["source"], { kind: "local" }>,
  kept: readonly KeptSave[],
): Promise<void> {
  // Safari before 26 has private files but cannot stream into them.
  if (!("createWritable" in (globalThis.FileSystemFileHandle?.prototype ?? {}))) return;
  if (fileVersion === null || fileVersion.size > MAX_BYTES) return;
  // Not by file time: a program can send the same save again with a new one.
  if (
    kept.some((x) => sameDate(x.identity.date, identity.date) && x.file.size === fileVersion.size)
  )
    return;
  const file = ref.kind === "handle" ? await ref.file.getFile() : ref.file;
  // The game wrote over the file since the parse, so these bytes have another date.
  if (!sameFileVersion(file, fileVersion)) return;
  const dir = await (
    await keptDir(true)
  ).getDirectoryHandle(encodeURIComponent(identity.playthroughId), { create: true });
  const name = [
    file.lastModified,
    formatIsoDate(identity.date),
    encodeURIComponent(country),
    file.name,
  ].join(",");
  const copy = await dir.getFileHandle(name, { create: true });
  await file.stream().pipeTo(await copy.createWritable());
}

let syncing: Promise<void> = Promise.resolve();

/** Bring the campaign's kept saves into the registry, and keep the open save if it is local. */
export function syncKeptSaves(
  identity: KeptSave["identity"],
  country: string,
  source: OpenSave["source"],
): Promise<void> {
  syncing = (async () => {
    const kept = await keptSaves(identity.playthroughId);
    localSaveRegistry.addKept(kept);
    if (source.kind === "local") await keepSave(identity, country, source, kept);
  })();
  return syncing;
}

export async function forgetCampaign(playthroughId: PlaythroughId): Promise<void> {
  await (await keptDir(false)).removeEntry(encodeURIComponent(playthroughId), { recursive: true });
  localSaveRegistry.removeKept(playthroughId);
}
