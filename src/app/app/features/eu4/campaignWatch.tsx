import { proxy } from "comlink";
import { useEffect, useLayoutEffect, useRef } from "react";
import { create } from "zustand";
import { useCampaignNavigation } from "@/features/campaign/CampaignProvider";
import { thinCopies } from "@/features/campaign/keptSaves";
import {
  campaignEntries,
  isReadable,
  isUnread,
  localSaveRegistry,
} from "@/features/campaign/localSaves";
import { SaveParseError, collectSave } from "@/features/campaign/reader";
import type { OpenSave, PlaythroughId } from "@/features/campaign/types";
import { captureException } from "@/lib/captureException";
import { emitEvent } from "@/lib/events";
import { useEu4History } from "./analysis/store";
import { useEu4Context } from "./store";
import type { Eu4Store } from "./store";
import { saveParents } from "./saveTree";
import { savesToThin } from "./thinning";
import {
  advanceWatchFolder,
  forgetWatchFolder,
  readWatchFolder,
  writeWatchFolder,
} from "./watchFolder";
import type { WatchFolder } from "./watchFolder";
import { getEu4Worker } from "./worker/getEu4Worker";

/** What the page shows of the watch. */
export type Watching = Readonly<{
  /** The name of the watched folder. */
  name: string;
  /** The key of the campaign save that was open when the page began to watch. */
  start: string;
  /** The entry that the map last followed the game to. */
  followed: string | null;
  /** When the game last wrote a save while the page watched, in ms since the epoch. */
  lastWrite: number | null;
  /** The folder could not be read. Each look tries again. */
  unreadable: boolean;
}>;

/** The watch of this tab. It outlives campaign navigation. */
export const useEu4Watch = create<{ watching: Watching | null }>()(() => ({ watching: null }));

const update = (patch: Partial<Watching>) =>
  useEu4Watch.setState(({ watching }) => ({ watching: watching && { ...watching, ...patch } }));

/** What the watch remembers between looks. A stop discards it. */
type Watch = {
  folder: WatchFolder;
  /** When each file in the folder was first listed, in ms since the epoch, by its stamp. */
  listed: ReadonlyMap<string, number>;
  /**
   * The stamps of the files in the folder that this page has dealt with. False
   * for a save that could not be copied, which the next page load reads again.
   */
  done: Map<string, boolean>;
  /** The stamps of files on which the reader failed once, such as for lack of memory. */
  failed: Set<string>;
  /** It kept a save since it last deleted older ones. */
  grown: boolean;
};
let watch: Watch | null = null;

function begin(folder: WatchFolder) {
  const done = new Map([...folder.seen].map((stamp) => [stamp, true]));
  watch = { folder, listed: new Map(), done, failed: new Set(), grown: false };
  useEu4Watch.setState({
    watching: {
      name: folder.folder.name,
      start: "",
      followed: null,
      lastWrite: null,
      unreadable: false,
    },
  });
}

/**
 * Keep each save that the game writes to a folder, and first those of this
 * campaign that it has.
 */
export async function startWatching(folder: FileSystemDirectoryHandle, campaign: PlaythroughId) {
  const chosen = { folder, campaign, begun: Date.now(), seen: new Set<string>() };
  await writeWatchFolder(chosen);
  begin(chosen);
  emitEvent({ kind: "Save watching" });
  void navigator.storage.persist();
}

/**
 * Watch the folder of an earlier page load again. A page can `ask` for the
 * permission only on a press. A refusal leaves the folder for the next press.
 */
export async function resumeWatching({ ask }: { ask: boolean }) {
  if (watch !== null) return;
  try {
    const folder = await readWatchFolder();
    if (folder === undefined) return;
    const options = { mode: "read" } as const;
    const permission = ask
      ? await folder.folder.requestPermission(options)
      : await folder.folder.queryPermission(options);
    if (permission === "granted" && watch === null) begin(folder);
  } catch {
    // A browser without IndexedDB or folder access, such as in a private window.
  }
}

export function stopWatching() {
  watch = null;
  useEu4Watch.setState({ watching: null });
  forgetWatchFolder().catch((error: unknown) => {
    captureException(error, { tags: { msg: "file-watcher" } });
  });
}

let holds = 0;

/** Leave the map on its save until the result is called. The watch still keeps new saves. */
export function holdMap() {
  holds++;
  return () => {
    holds--;
  };
}

/**
 * The view follows the game while the save on screen is the one that was the
 * latest of its campaign when it was put there.
 */
let following = false;

/** Call this each time that a save is put on screen, once the kept ones are in the registry. */
export function saveShown(open: OpenSave) {
  const shown = open.source.kind === "local" ? open.source.file : null;
  following =
    shown !== null &&
    !localSaveRegistry.entries().some(
      ({ game, identity, problem, file }) =>
        game === "eu4" &&
        problem === null &&
        // The campaign of a save that was just selected is not known yet.
        (identity === null || identity.playthroughId === open.playthroughId) &&
        file.lastModified > shown.lastModified,
    );
}

const LOOK_MS = 5000;
/** A file that did not change for this long is written in full. */
const SETTLED_MS = 1000;

type WatchContext = {
  store: Eu4Store;
  open: OpenSave;
  /** The key of the save on screen in the campaign list. */
  openKey: string | null;
  /** The key of the save that campaign navigation opens now. */
  opening: string | null;
};

/** The last look, which can be of an earlier view, such as before a step to another route. */
let looking: Promise<boolean> = Promise.resolve(false);

/** Look at the watched folder while a save is open. */
export function Eu4CampaignWatch({
  open,
  listed,
}: {
  open: OpenSave | null;
  /** The browser's kept saves of the open campaign are in the registry. */
  listed: boolean;
}) {
  const store = useEu4Context();
  const nav = useCampaignNavigation();
  const watched = useEu4Watch((state) => state.watching !== null);
  const context = open && {
    store,
    open,
    openKey: nav?.line[nav.openIndex]?.key ?? null,
    opening: nav?.opening ?? null,
  };
  const latest = useRef<WatchContext | null>(null);
  useLayoutEffect(() => {
    latest.current = context;
    return () => {
      latest.current = null;
    };
  });

  useEffect(() => {
    void resumeWatching({ ask: false });
  }, []);

  useEffect(() => {
    if (open !== null && listed) saveShown(open);
  }, [open, listed]);

  useEffect(() => {
    if (!watched || !listed) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      let soon = false;
      try {
        const before = looking;
        looking = (async () => {
          await before.catch(() => {});
          return look(() => latest.current);
        })();
        soon = await looking;
      } catch (error) {
        captureException(error, { tags: { msg: "file-watcher" } });
      }
      if (!stopped) timer = setTimeout(poll, soon ? SETTLED_MS : LOOK_MS);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [watched, listed]);

  return null;
}

const stampOf = ({ name, size, lastModified }: File) => `${size}~${lastModified}~${name}`;
/** A stamp without the name of its file. */
const writeOf = (stamp: string) => stamp.split("~", 2).join("~");

/** The saves in a folder. A file that the game has locked is only a name. */
async function listSaves(folder: FileSystemDirectoryHandle) {
  const handles: FileSystemFileHandle[] = [];
  for await (const handle of folder.values()) {
    if (handle.kind === "file" && handle.name.toLowerCase().endsWith(".eu4")) handles.push(handle);
  }
  // In parallel, a list of 1000 saves takes about a third of the time.
  const files = await Promise.all(handles.map((x) => x.getFile().catch(() => x.name)));
  return {
    files: files.filter((x) => typeof x !== "string"),
    locked: files.filter((x) => typeof x === "string"),
  };
}

/**
 * List the folder, keep the saves that it has since the last look, the newest
 * first, and let the map follow the game. What the game writes meanwhile waits
 * for the next look. It ends early when the watch stops or the view closes,
 * which has no context. True while the game can still be writing a file.
 */
export async function look(context: () => WatchContext | null): Promise<boolean> {
  const current = watch;
  const view = context();
  if (current === null || view === null) return false;
  if (useEu4Watch.getState().watching?.start === "" && view.openKey !== null)
    update({ start: view.openKey });

  const listing = await listSaves(current.folder.folder).catch(() => null);
  if (watch !== current) return false;
  const unreadable = listing === null;
  if (useEu4Watch.getState().watching?.unreadable !== unreadable) update({ unreadable });
  if (listing === null) return false;

  const now = Date.now();
  const { files, locked } = listing;
  const { listed, done } = current;
  current.listed = new Map(files.map((x) => [stampOf(x), listed.get(stampOf(x)) ?? now]));
  // The game renames its autosaves. Read again, those of a forgotten campaign would come back.
  const gone = new Map<string, boolean>();
  for (const [stamp, kept] of done) {
    if (current.listed.has(stamp)) continue;
    gone.set(writeOf(stamp), kept);
    // A locked file can still be the one that was read.
    if (!locked.some((name) => stamp.endsWith(`~${name}`))) done.delete(stamp);
  }
  for (const stamp of current.listed.keys()) {
    const kept = gone.get(writeOf(stamp));
    if (kept !== undefined) done.set(stamp, kept);
  }

  const unread = files.filter((x) => !done.has(stampOf(x)));
  const settled = unread
    .filter((x) => now - current.listed.get(stampOf(x))! >= SETTLED_MS)
    .sort((a, b) => b.lastModified - a.lastModified);
  for (const file of settled) {
    await keep(current, file);
    await follow(current, context);
    if (watch !== current || context() === null) break;
  }
  // Such as to a save that came while the Upload sheet was open.
  if (settled.length === 0) await follow(current, context);
  if (current.grown && (await thin(context))) current.grown = false;
  if (watch !== current) return false;
  await store(current);
  return unread.length > settled.length;
}

/** Store what the watch has dealt with, for the next page load. */
async function store(current: Watch) {
  const seen = new Set([...current.done].flatMap(([stamp, kept]) => (kept ? [stamp] : [])));
  const before = current.folder.seen;
  if (before.size === seen.size && [...seen].every((x) => before.has(x))) return;
  current.folder = { ...current.folder, seen };
  await advanceWatchFolder(current.folder);
}

/**
 * Keep a save and list it, but one from before the watch only if it is of the
 * campaign that the player watches the folder for. The next look tries again
 * when the file could not be read, as after the game wrote over it. When the
 * reader failed, it tries once more, and then the next page load does.
 */
async function keep(current: Watch, file: File) {
  const { folder, done, failed } = current;
  const stamp = stampOf(file);
  const wanted = file.lastModified < folder.begun ? folder.campaign : undefined;
  let read;
  try {
    read = await collectSave(file, wanted);
  } catch (error) {
    if (!(await isReadable(file))) return;
    // A file that can be read, but not parsed, is no save. It gets another time when it changes.
    if (error instanceof SaveParseError) done.set(stamp, true);
    else {
      captureException(error, { tags: { msg: "file-watcher" } });
      if (failed.has(stamp)) done.set(stamp, false);
      failed.add(stamp);
    }
    return;
  }
  done.set(stamp, read === null || read.kept !== null);
  if (read === null) return;
  const { kept, ...save } = read;
  const lastWrite = useEu4Watch.getState().watching?.lastWrite ?? folder.begun;
  if (file.lastModified >= lastWrite) update({ lastWrite: file.lastModified });
  current.grown ||= kept !== null;
  localSaveRegistry.add("eu4", [
    { ...save, file: kept?.file ?? file, kept: kept?.copyName ?? false },
  ]);
}

/**
 * Delete the older saves that the watch kept of the open campaign. False when
 * it has to wait: another tab has the campaign open, or this one still reads or
 * analyzes saves, opens one, or has the Upload sheet open, which can offer them.
 */
async function thin(context: () => WatchContext | null): Promise<boolean> {
  const campaign = context()?.open.playthroughId ?? null;
  const entries = localSaveRegistry.entries().filter((x) => x.game === "eu4");
  if (campaign === null || entries.some(isUnread)) return false;
  const saves = campaignEntries(entries, "eu4", campaign);
  const parents = await saveParents(saves);
  return thinCopies(campaign, (watched) => {
    const view = context();
    if (view?.open.playthroughId !== campaign || view.opening !== null) return null;
    if (holds > 0 || useEu4History.getState().progress !== null) return null;
    const { source } = view.open;
    const old = savesToThin(
      saves.map(({ id, kept, identity }) => ({
        id,
        year: identity.date.year,
        copy: kept || null,
        byWatch: kept ? watched.has(kept) : false,
      })),
      parents,
      source.kind === "local" ? source.entryId : null,
    );
    localSaveRegistry.remove("eu4", campaign, new Set(old.map((x) => x.id)));
    return old.map((x) => x.copy);
  });
}

/** Show the latest save that the game wrote in place of the one before it. */
async function follow(current: Watch, context: () => WatchContext | null) {
  const view = context();
  if (watch !== current || view === null) return;
  const { store, open } = view;
  if (open.source.kind !== "local") return;
  const { file } = open.source;
  const shows = () => context()?.store === store;
  const free = () => following && holds === 0 && shows() && context()?.opening === null;
  const latest = campaignEntries(localSaveRegistry.entries(), "eu4", open.playthroughId).findLast(
    (x) => x.problem === null,
  );
  if (!free() || !latest) return;
  if (latest.file.lastModified <= Math.max(file.lastModified, current.folder.begun)) return;
  const worker = getEu4Worker();
  let result;
  try {
    // The Upload sheet can open while the save is parsed.
    result = await worker.eu4Follow(
      file,
      latest.file,
      proxy(async () => free()),
    );
  } catch (error) {
    localSaveRegistry.parseFailed(latest.id);
    captureException(error, { tags: { msg: "file-watcher" } });
    return;
  }
  // Without a result, the page stays on its save. With one, the worker has the next, so it shows.
  if (result === null || !shows()) return;
  emitEvent({ kind: "Save parsed", game: "eu4", source: "watched" });
  update({ followed: latest.id });
  const countries = await worker.eu4GetCountries();
  await store.getState().actions.updateSave({ ...result, countries, file: latest.file });
}
