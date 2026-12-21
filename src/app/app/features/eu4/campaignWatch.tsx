import { useEffect, useLayoutEffect, useRef } from "react";
import { create } from "zustand";
import { useCampaignNavigation } from "@/features/campaign/CampaignProvider";
import { isReadable, localSaveRegistry } from "@/features/campaign/localSaves";
import type { LocalSaveEntry } from "@/features/campaign/localSaves";
import { SaveParseError, readSave } from "@/features/campaign/reader";
import type { OpenSave, PlaythroughId } from "@/features/campaign/types";
import { captureException } from "@/lib/captureException";
import { emitEvent } from "@/lib/events";
import { useEu4Context } from "./store";
import type { Eu4Store } from "./store";
import { forgetWatchFolder, readWatchFolder, writeWatchFolder } from "./watchFolder";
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
  /** When each file of the folder was first seen as it is now, by name. */
  seen: Map<string, { stamp: string; at: number }>;
  /** The saves since `folder.since` that this page has dealt with. */
  done: Set<string>;
  /** The files that a report says could not be read. */
  reported: Set<string>;
  /** A save could not be copied, so the next page load reads it again. */
  notKept: boolean;
  /** The save that was on screen while it was the latest of its campaign: only that one follows. */
  view: string | null;
  /** The latest save of the open campaign that this watch read. */
  latest: LocalSaveEntry | null;
  /** The entry that the view failed on, so a look does not parse it again. */
  failedView: string | null;
};
let watch: Watch | null = null;

function begin(folder: WatchFolder) {
  watch = {
    folder,
    seen: new Map(),
    done: new Set(),
    reported: new Set(),
    notKept: false,
    view: null,
    latest: null,
    failedView: null,
  };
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
  const chosen = { folder, campaign, begun: Date.now(), since: null };
  begin(chosen);
  emitEvent({ kind: "Save watching" });
  void navigator.storage.persist();
  await writeWatchFolder(chosen);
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

/** Leave the map on its save while a component is mounted. The watch still keeps new saves. */
export function useHoldMap() {
  useEffect(() => {
    holds++;
    return () => {
      holds--;
    };
  }, []);
}

const LOOK_MS = 5000;
/** A file that did not change for this long is written in full. */
const SETTLED_MS = 1000;

type WatchContext = {
  store: Eu4Store;
  open: OpenSave | null;
  /** The key of the save on screen in the campaign list. */
  openKey: string | null;
  /** The key of the save that campaign navigation opens now. */
  opening: string | null;
  /** The browser's kept saves of the open campaign are in the registry. */
  listed: boolean;
};

let looking: Promise<boolean> | null = null;

/** Look at the watched folder while a save is open. */
export function Eu4CampaignWatch({ open, listed }: Pick<WatchContext, "open" | "listed">) {
  const store = useEu4Context();
  const nav = useCampaignNavigation();
  const watched = useEu4Watch((state) => state.watching !== null);
  const context = {
    store,
    open,
    openKey: nav?.line[nav.openIndex]?.key ?? null,
    opening: nav?.opening ?? null,
    listed,
  };
  const latest = useRef<WatchContext>(context);
  useLayoutEffect(() => {
    latest.current = context;
  });

  useEffect(() => {
    void resumeWatching({ ask: false });
  }, []);

  useEffect(() => {
    if (!watched) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      let settling = false;
      try {
        // A look of an earlier view can still run, such as after a step to another route.
        settling = await (looking ??= look(() => latest.current).finally(() => (looking = null)));
      } catch (error) {
        captureException(error, { tags: { msg: "file-watcher" } });
      }
      if (!stopped) timer = setTimeout(poll, settling ? SETTLED_MS : LOOK_MS);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [watched]);

  return null;
}

/** A write of the game, whatever its file is called: a rotated autosave keeps its time. */
const stampOf = (file: File) => `${file.size}~${file.lastModified}`;

async function listSaves(folder: FileSystemDirectoryHandle): Promise<File[]> {
  const handles: FileSystemFileHandle[] = [];
  for await (const handle of folder.values()) {
    if (handle.kind === "file" && handle.name.toLowerCase().endsWith(".eu4")) handles.push(handle);
  }
  // In parallel, a list of 1000 saves takes about a third of the time.
  const files = await Promise.all(handles.map((x) => x.getFile().catch(() => null)));
  return files.filter((x) => x !== null);
}

/**
 * Keep the saves that the folder has since the last look, the newest first,
 * and let the map follow the game. True while a file is still being written.
 */
export async function look(context: () => WatchContext): Promise<boolean> {
  const current = watch;
  if (current === null) return false;
  const { open, openKey, listed } = context();
  if (useEu4Watch.getState().watching?.start === "" && openKey !== null) update({ start: openKey });
  // A kept save can be later than the open one.
  if (listed) noteView(current, open);

  const failed = new Set<string>();
  while (watch === current) {
    // The game rotates its autosaves, so the folder is listed again after each save.
    const files = await listSaves(current.folder.folder).catch(() => null);
    if (watch !== current) return false;
    if (useEu4Watch.getState().watching?.unreadable !== (files === null))
      update({ unreadable: files === null });
    if (files === null) return false;

    const { since } = current.folder;
    const now = Date.now();
    const { seen } = current;
    current.seen = new Map(
      files.map((file) => {
        const stamp = stampOf(file);
        const before = seen.get(file.name);
        return [file.name, before?.stamp === stamp ? before : { stamp, at: now }];
      }),
    );
    const unread = files.filter(
      (x) => (since === null || x.lastModified > since) && !current.done.has(stampOf(x)),
    );
    const next = unread
      .filter((x) => now - current.seen.get(x.name)!.at >= SETTLED_MS && !failed.has(stampOf(x)))
      .reduce<File | null>((a, b) => (a && a.lastModified >= b.lastModified ? a : b), null);

    if (next === null) {
      await follow(current, context);
      if (unread.length === 0 && !current.notKept) await advance(current, files);
      return unread.length > 0;
    }
    if (await keep(current, next, context)) current.done.add(stampOf(next));
    else failed.add(stampOf(next));
    await follow(current, context);
  }
  return false;
}

/** Every save that the folder has is kept, so the next page load starts after them. */
async function advance(current: Watch, files: readonly File[]) {
  const since = files.reduce((a, b) => Math.max(a, b.lastModified), current.folder.since ?? 0);
  if (since === current.folder.since) return;
  current.folder = { ...current.folder, since };
  current.done.clear();
  await writeWatchFolder(current.folder);
}

/**
 * Keep a save, and list it if its campaign is open. False when the file could
 * not be read, as after the game wrote over it, or when the reader failed: the
 * next look tries again.
 */
async function keep(current: Watch, file: File, context: () => WatchContext): Promise<boolean> {
  const { campaign, begun } = current.folder;
  // Of the saves from before the watch, only those of its campaign are its own.
  const wanted = file.lastModified < begun ? campaign : undefined;
  let read;
  try {
    read = await readSave("eu4", file, wanted);
  } catch (error) {
    if (!(await isReadable(file))) return false;
    // A file that can be read, but not parsed, is no save. It gets another time when it changes.
    if (error instanceof SaveParseError) return true;
    if (!current.reported.has(stampOf(file))) {
      current.reported.add(stampOf(file));
      captureException(error, { tags: { msg: "file-watcher" } });
    }
    return false;
  }
  const { identity, kept } = read;
  if (identity.playthroughId === null || (wanted && identity.playthroughId !== wanted)) return true;
  if (kept === null) current.notKept = true;
  if (watch !== current) return true;
  // The newest file is read first.
  const { lastWrite } = useEu4Watch.getState().watching!;
  if (file.lastModified >= Math.max(begun, lastWrite ?? 0))
    update({ lastWrite: file.lastModified });
  if (identity.playthroughId !== context().open?.playthroughId) return true;
  const [entry] = localSaveRegistry.add("eu4", [
    { file: kept?.file ?? file, identity, kept: kept?.copyName ?? false },
  ]);
  const { latest } = current;
  if (
    latest?.identity?.playthroughId !== identity.playthroughId ||
    latest.file.lastModified < file.lastModified
  )
    current.latest = entry;
  return true;
}

/** Remember the open save while no save of its campaign is later: the map follows on from it. */
function noteView(current: Watch, open: OpenSave | null) {
  if (open?.source.kind !== "local" || open.source.entryId === null) return;
  const { entryId, file } = open.source;
  const later = localSaveRegistry
    .entries()
    .some(
      (x) =>
        x.game === "eu4" &&
        x.identity?.playthroughId === open.playthroughId &&
        x.file.lastModified > file.lastModified,
    );
  if (!later) current.view = entryId;
}

/** Show the latest save that the game wrote in place of the one before it. */
async function follow(current: Watch, context: () => WatchContext) {
  const { latest } = current;
  const { store, open, opening } = context();
  if (holds > 0 || opening !== null || latest === null || open?.source.kind !== "local") return;
  const { entryId, file } = open.source;
  if (
    entryId !== current.view ||
    latest.id === current.failedView ||
    latest.identity?.playthroughId !== open.playthroughId ||
    latest.file.lastModified <= Math.max(file.lastModified, current.folder.begun)
  )
    return;
  const worker = getEu4Worker();
  const result = await worker.eu4Follow(file, latest.file).catch((error: unknown) => {
    current.failedView = latest.id;
    captureException(error, { tags: { msg: "file-watcher" } });
    return null;
  });
  // Without a result, another save opened. With one, the worker has the save, so the view shows it.
  if (result === null || context().store !== store) return;
  emitEvent({ kind: "Save parsed", game: "eu4", source: "watched" });
  current.view = latest.id;
  update({ followed: latest.id });
  const countries = await worker.eu4GetCountries();
  await store.getState().actions.updateSave({ ...result, countries, file: latest.file });
}
