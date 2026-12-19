import { useEffect, useLayoutEffect, useRef } from "react";
import { create } from "zustand";
import { useCampaignNavigation } from "@/features/campaign/CampaignProvider";
import { localSaveRegistry, registerLocalSaves } from "@/features/campaign/localSaves";
import { readSaveIdentity } from "@/features/campaign/reader";
import { fileVersion, localSaveName, sameFileVersion } from "@/features/campaign/types";
import type { FileVersion, LocalSaveRef, OpenSave, PlaythroughId } from "@/features/campaign/types";
import { analysisAdmission } from "@/features/campaign/analysis/admission";
import { isAnalysisPaused } from "@/features/campaign/analysis/analysisState";
import { captureException } from "@/lib/captureException";
import { emitEvent } from "@/lib/events";
import { toast } from "@/lib/toast";
import { importEu4Write } from "./analysis/analyzeCampaign";
import { useEu4History } from "./analysis/store";
import { useEu4Context } from "./store";
import type { Eu4Store } from "./store";
import { getEu4Worker } from "./worker/getEu4Worker";

/** The file that the game writes, while the player watches it. */
export type WatchedFile = Readonly<{
  /** The watch run, which the campaign points of its writes name. */
  watch: string;
  entryId: string;
  name: string;
  playthroughId: PlaythroughId;
  /** The file as the player opened it when the watch began. */
  startVersion: FileVersion | null;
  /** When the game last wrote the file, in ms since the epoch. */
  lastWrite: number;
  /** The file or its folder could not be found or opened. Each poll tries again. */
  unreadable: boolean;
  /** The last write did not parse, such as while the game writes it. */
  writing: boolean;
  /**
   * The game's save folder, outside of ironman, where autosaves go to other
   * files. The watch moves to each newer save of the campaign in it.
   */
  folder: FileSystemDirectoryHandle | null;
}>;

/** The watched file of this tab. It outlives campaign navigation. */
export const useEu4Watch = create<{ watching: WatchedFile | null }>()(() => ({ watching: null }));

/** What a watch remembers between polls. A stop discards it. */
type WatchRun = {
  watch: string;
  /** The newest write of the folder that the watch has seen. */
  since: number;
  /** The saves of other campaigns in the folder, by name, at their time. */
  rejected: Map<string, number>;
  /**
   * The save that the watch last put on screen: the open save when the watch
   * began, until the view reads a newer save of the folder. The view follows
   * the watch while the store shows it, so only a navigation ends that.
   */
  view: { ref: LocalSaveRef; entryId: string };
  /** The write that the view failed on, so a poll does not parse it again. */
  failedView: FileVersion | null;
  /** The write whose figures failed or need no reading. */
  doneFigures: FileVersion | null;
};
let run: WatchRun | null = null;

async function listSaves(folder: FileSystemDirectoryHandle) {
  const handles: FileSystemFileHandle[] = [];
  for await (const handle of folder.values()) {
    if (handle.kind === "file" && handle.name.toLowerCase().endsWith(".eu4")) handles.push(handle);
  }
  // In parallel, a sweep of 1000 saves takes about a third of the time.
  const files = await Promise.all(handles.map((x) => x.getFile().catch(() => null)));
  return handles.flatMap((handle, i) => {
    const file = files[i];
    return file === null ? [] : [{ handle, file }];
  });
}

/**
 * The newest save of the campaign that the game wrote to the folder since
 * the last one. Null when it is the watched file, which reads its own writes.
 */
async function nextFolderWrite(
  run: WatchRun,
  folder: FileSystemDirectoryHandle,
  watched: LocalSaveRef,
  playthroughId: PlaythroughId,
) {
  // A rename keeps the time of a write, so a rotated autosave is not a write.
  const written = (await listSaves(folder))
    .filter(
      ({ handle, file }) =>
        file.lastModified > run.since && run.rejected.get(handle.name) !== file.lastModified,
    )
    .sort((a, b) => b.file.lastModified - a.file.lastModified);
  for (const write of written) {
    const own = watched.kind === "handle" && (await watched.file.isSameEntry(write.handle));
    const identity = own ? null : await readSaveIdentity("eu4", write.file).catch(() => null);
    if (own) {
      run.since = write.file.lastModified;
      return null;
    }
    // Taken once the watch moves to it; until then each poll finds it again.
    if (identity?.playthroughId === playthroughId) return write;
    // Another campaign, or a save that the game still writes, which a later write gives another time.
    run.rejected.set(write.handle.name, write.file.lastModified);
  }
  return null;
}

/**
 * Watch the file of the open save, if it is a local file that the browser
 * can read again, or the saves of its campaign in a folder.
 */
export async function startWatching(
  open: OpenSave,
  folder: FileSystemDirectoryHandle | null = null,
) {
  if (open.source.kind !== "local") return;
  const { entryId, ref, fileVersion } = open.source;
  const { playthroughId } = open;
  if (entryId === null || playthroughId === null) return;
  if (folder === null && ref.kind !== "handle") return;
  // The saves in the folder before the watch are not its writes.
  let since = fileVersion?.lastModified ?? 0;
  for (const { file } of folder ? await listSaves(folder) : []) {
    since = Math.max(since, file.lastModified);
  }
  const watch = crypto.randomUUID();
  run = {
    watch,
    since,
    rejected: new Map(),
    view: { ref, entryId },
    failedView: null,
    doneFigures: null,
  };
  emitEvent({ kind: "Save watching" });
  useEu4Watch.setState({
    watching: {
      watch,
      entryId,
      name: localSaveName(ref),
      playthroughId,
      startVersion: fileVersion,
      lastWrite: fileVersion?.lastModified ?? 0,
      unreadable: false,
      writing: false,
      folder,
    },
  });
  // Watching charts each write, so the campaign's other files are read too.
  // A paused campaign stays paused, such as after its memory ran out.
  const history = useEu4History.getState();
  if (!history.analysisEnabledCampaigns.includes(playthroughId))
    history.enableAnalysis(playthroughId);
}

export function stopWatching() {
  run = null;
  useEu4Watch.setState({ watching: null });
}

/** True when the open save is the watched file. */
export function isWatchedOpen(watching: WatchedFile | null, open: OpenSave | null) {
  return !!watching && open?.source.kind === "local" && open.source.entryId === watching.entryId;
}

const otherCampaignText = (name: string) => `${name} now holds another campaign. Watching stopped.`;

const POLL_MS = 5000;
/** The mounted EU4 views. */
let mounted = 0;

/**
 * Leaving the EU4 view ends the watch. A campaign step to another route
 * mounts the next view at once, while its save still loads.
 */
export function useWatchLifetime() {
  useEffect(() => {
    mounted++;
    return () => {
      mounted--;
      setTimeout(() => {
        if (mounted === 0) stopWatching();
      });
    };
  }, []);
}
let reading: Promise<void> | null = null;

/**
 * Read each new write of the watched file. The open save follows it in
 * place, and its figures join the campaign analysis.
 */
export function Eu4CampaignWatch({ open }: { open: OpenSave | null }) {
  const store = useEu4Context();
  const nav = useCampaignNavigation();
  const watching = useEu4Watch((state) => state.watching);
  const latest = useRef({ store, open, opening: nav?.opening ?? null });
  useLayoutEffect(() => {
    latest.current = { store, open, opening: nav?.opening ?? null };
  });

  // Opening a save of another campaign ends the watch.
  const otherCampaign =
    !!watching && !!open?.playthroughId && open.playthroughId !== watching.playthroughId;
  const watchedOpen = isWatchedOpen(watching, open);
  const name = watching?.name;
  useEffect(() => {
    if (!otherCampaign) return;
    stopWatching();
    // While the campaign is paused, a write is not read in full until the file opens.
    if (watchedOpen && name) toast.info(otherCampaignText(name));
  }, [otherCampaign, watchedOpen, name]);

  const entryId = watching?.entryId;
  useEffect(() => {
    if (!entryId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      const started = Date.now();
      try {
        // A read of an earlier loop can still run, such as after a quick stop and start.
        await (reading ??= readWrite(() => latest.current).finally(() => (reading = null)));
      } catch (error) {
        captureException(error, { tags: { msg: "file-watcher" } });
      } finally {
        if (!stopped) timer = setTimeout(poll, Math.max(0, started + POLL_MS - Date.now()));
      }
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [entryId]);

  return null;
}

type WatchContext = {
  store: Eu4Store;
  open: OpenSave | null;
  /** The key of the save that campaign navigation opens now. */
  opening: string | null;
};

/**
 * Read the watch's next write once: the watched file, or a newer save of the
 * campaign in its folder, which the watch moves to. The view follows the
 * write, and analysis keeps its figures.
 */
export async function readWrite(context: () => WatchContext) {
  const watching = useEu4Watch.getState().watching;
  const watchRun = run;
  if (!watching || watchRun?.watch !== watching.watch) return;
  // The player can stop the watch, or open another campaign, during a read.
  const current = () =>
    useEu4Watch.getState().watching?.watch === watching.watch &&
    context().open?.playthroughId === watching.playthroughId;
  const update = (patch: Partial<WatchedFile>) =>
    useEu4Watch.setState((state) =>
      state.watching?.watch === watching.watch
        ? { watching: { ...state.watching, ...patch } }
        : state,
    );
  // The save on screen, which the worker must still hold when the view reads a write.
  const { view } = watchRun;
  let entry = localSaveRegistry.get(watching.entryId);
  let file: File | null = null;
  if (entry && watching.folder) {
    const write = await nextFolderWrite(
      watchRun,
      watching.folder,
      entry.ref,
      watching.playthroughId,
    ).catch(() => undefined);
    // The folder is gone, or the browser lost its permission to read it. Each poll tries again.
    if (write === undefined) return update({ unreadable: true });
    if (write) {
      [entry] = await registerLocalSaves("eu4", [
        { kind: "handle", file: write.handle, name: write.handle.name },
      ]);
      file = write.file;
      if (!current()) return;
    }
  }
  const moved = file !== null;
  const handle = entry?.ref.kind === "handle" ? entry.ref.file : null;
  // A dropped file, watched through its folder, never changes: its figures start the run.
  file ??=
    entry?.ref.kind === "file"
      ? entry.ref.file
      : handle && (await handle.getFile().catch(() => null));
  if (!entry || !file) {
    update({ unreadable: true });
    return;
  }
  const version = fileVersion(file);
  const failedBefore = (x: FileVersion | null) => !!x && sameFileVersion(x, version);
  if (watching.unreadable) update({ unreadable: false });
  const stop = () => {
    if (!current()) return;
    stopWatching();
    toast.info(otherCampaignText(watching.name));
  };

  const { store, opening } = context();
  // A paused campaign, such as after a failure, keeps no new figures until it resumes.
  const keeps = () => {
    const history = useEu4History.getState();
    return (
      history.analysisEnabledCampaigns.includes(watching.playthroughId) &&
      !isAnalysisPaused(history, watching.playthroughId)
    );
  };
  // Only a navigation to another save ends the view's following; a failed parse does not.
  const viewFollows = store.getState().save.input === view.ref && opening === null;
  // A write of another file than the view's, such as after the view failed on a newer save.
  const viewMoves = entry.id !== view.entryId;
  const parsed = store.getState().save.fileVersion;
  const viewBehind = viewMoves || !parsed || !sameFileVersion(parsed, version);
  // A write that the view failed on is not parsed again, but its figures are still read.
  if (handle && viewFollows && viewBehind && !failedBefore(watchRun.failedView)) {
    const result = await getEu4Worker()
      .eu4Reparse(view.ref, handle, file, watching.playthroughId, viewMoves)
      .catch((error: unknown) => {
        // The game can still be writing the file. The next write is read again.
        watchRun.failedView = version;
        update({ writing: true });
        captureException(error, { tags: { msg: "file-watcher" } });
        return null;
      });
    if (result?.kind === "otherCampaign") return stop();
    // The worker has the write now, so the view follows it even if the watch stopped.
    if (result?.kind === "updated" && context().store === store) {
      update({ writing: false });
      emitEvent({ kind: "Save parsed", game: "eu4", source: "watched" });
      const { meta, achievements, fileVersion } = result;
      const countries = await getEu4Worker().eu4GetCountries();
      const input = viewMoves ? entry.ref : view.ref;
      await store
        .getState()
        .actions.updateSave({ meta, achievements, fileVersion, countries, input });
      watchRun.view = { ref: input, entryId: entry.id };
    }
  }
  // The watch moves to a newer save of the folder. A view that could not read
  // it stays on its save, and reads the next write of the watch.
  if (moved) {
    watchRun.since = file.lastModified;
    update({
      entryId: entry.id,
      name: entry.name,
      startVersion: null,
      lastWrite: file.lastModified,
      writing: false,
    });
  } else if (file.lastModified !== watching.lastWrite) {
    update({ lastWrite: file.lastModified });
  }

  // Without kept figures, the registry reads the date of a write, which the campaign shows.
  const readDate = async () => {
    const registered = localSaveRegistry.get(entry.id);
    const now = useEu4Watch.getState().watching;
    if (isWatchedOpen(now, context().open) || !registered?.version) return;
    if (!sameFileVersion(registered.version, file)) await localSaveRegistry.verify(entry.id);
  };
  if (!keeps()) return readDate();
  const read = useEu4History.getState().sources[entry.id];
  if (read && sameFileVersion(read.version, version) && current()) {
    // Analysis read the file before the watch began, also in an earlier run: that point starts this run.
    const { points } = useEu4History.getState();
    const point = points[read.snapshotId];
    if (point && point.watch !== watching.watch)
      useEu4History.setState({
        points: { ...points, [read.snapshotId]: { ...point, watch: watching.watch } },
      });
  }
  if ((read && sameFileVersion(read.version, version)) || failedBefore(watchRun.doneFigures))
    return readDate();
  // The write goes next after the import that runs now, such as a batch of uploads. During a
  // longer one, each poll lets the view follow the next write, then waits again.
  await Promise.race([
    analysisAdmission().idle(),
    new Promise((resolve) => setTimeout(resolve, POLL_MS)),
  ]);
  if (!current()) return;
  if (!keeps()) return readDate();
  // The file as the player opened it starts the run; the game did not go back.
  const start =
    !moved && !!watching.startVersion && sameFileVersion(watching.startVersion, version);
  const outcome = await importEu4Write(entry, file, watching.playthroughId, watching.watch, start);
  switch (outcome.kind) {
    case "otherCampaign":
      return stop();
    case "failed":
      watchRun.doneFigures = version;
      update({ writing: true });
      return readDate();
    case "busy":
      return readDate();
    case "kept":
      update({ writing: false });
      return;
  }
}
