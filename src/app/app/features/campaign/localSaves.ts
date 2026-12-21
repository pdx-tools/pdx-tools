import { createStore } from "zustand/vanilla";
import { useStore } from "zustand";
import { sameDate } from "@/features/timeline/date";
import { captureException } from "@/lib/captureException";
import { readSave } from "./reader";
import type { SaveRead } from "./reader";
import type { SavePast } from "./keptSaves";
import type { SaveGameInput } from "@/features/engine/engineStore";
import type {
  CampaignGame,
  LocalSaveProblem,
  OpenSave,
  PlaythroughId,
  SaveIdentity,
} from "./types";

/** A local save available during this browser session. It never changes. */
export type LocalSaveEntry = Readonly<{
  id: string;
  game: CampaignGame;
  /** The save as it was selected, or the browser's own copy once there is one. */
  file: File;
  /** Null until the metadata is read. */
  identity: SaveIdentity | null;
  /**
   * Whether `file` is the browser's own copy. False when it could not be
   * copied. Null until that is tried, and for a game without copies.
   */
  kept: boolean | null;
  problem: LocalSaveProblem | null;
  /** The hash of its content, as an upload has it. Null until analysis reads the save. */
  hash: string | null;
  /** What tells its line from others. Null until analysis reads the save, and for a game without lines. */
  history: SavePast["history"] | null;
  /** Files selected together remain associated while their campaign identity is unknown. */
  batch: number;
}>;

/** A save that was read before, such as a kept one. */
export type KnownSave = Pick<LocalSaveEntry, "file" | "identity" | "kept"> &
  Partial<Pick<LocalSaveEntry, "hash" | "history">>;

/** The same write of the game under another name, such as a rotated autosave, is one save. */
const fileKey = ({ size, lastModified }: File) => `${size}~${lastModified}`;

/** True while a file has no identity, or no copy was tried of a save that gets one. */
export function isUnread({ game, identity, kept, problem }: LocalSaveEntry): boolean {
  return problem === null && (identity === null || (game === "eu4" && kept === null));
}

/** Keep local files and their metadata in one registry. */
export function createLocalSaveRegistry(
  readSave: (game: CampaignGame, file: File) => Promise<SaveRead>,
) {
  const store = createStore<{ entries: readonly LocalSaveEntry[]; batch: number }>()(() => ({
    entries: [],
    batch: 0,
  }));
  let nextId = 0;
  /** The entry of each file that was ever its file, by which an open save finds it. */
  const ids = new WeakMap<File, string>();

  /** Add saves, or renew the entries that hold them, and return the entries in selection order. */
  function add(game: CampaignGame, saves: readonly KnownSave[]): LocalSaveEntry[] {
    const state = store.getState();
    const batch = state.batch + 1;
    const entries = new Map(state.entries.map((entry) => [entry.id, entry]));
    const byKey = new Map(
      state.entries.flatMap((x) => (x.game === game ? [[fileKey(x.file), x.id] as const] : [])),
    );
    const selected = saves.map(({ file, identity, kept, ...read }) => {
      const id = byKey.get(fileKey(file)) ?? `local-${nextId++}`;
      byKey.set(fileKey(file), id);
      ids.set(file, id);
      const known = entries.get(id);
      const hash = read.hash ?? known?.hash ?? null;
      const history = read.history ?? known?.history ?? null;
      if (kept && known?.kept && known.problem === null) {
        entries.set(id, { ...known, hash, history });
        return id;
      }
      entries.set(id, {
        id,
        game,
        file,
        identity: identity ?? known?.identity ?? null,
        kept,
        problem: null,
        hash,
        history,
        // A selection makes a batch; a save that was read before is in none.
        batch: identity === null ? batch : (known?.batch ?? batch),
      });
      return id;
    });
    store.setState({ batch, entries: [...entries.values()] });
    return selected.map((id) => entries.get(id)!);
  }

  const register = (game: CampaignGame, files: readonly File[]): LocalSaveEntry[] =>
    add(
      game,
      files.map((file) => ({ file, identity: null, kept: null })),
    );

  function updateEntry(id: string, update: Partial<LocalSaveEntry>) {
    store.setState((state) => ({
      entries: state.entries.map((entry) => (entry.id === id ? { ...entry, ...update } : entry)),
    }));
  }

  function getLocalSave(id: string): LocalSaveEntry | undefined {
    return store.getState().entries.find((x) => x.id === id);
  }

  /** Share pending reads for each entry. */
  const reads = new Map<string, Promise<LocalSaveEntry | undefined>>();

  /**
   * Read the campaign and date of an entry, and keep a copy of a save that
   * gets one. The result is the entry that has the save then: another one,
   * if the browser had a copy of it from another time.
   */
  function read(id: string): Promise<LocalSaveEntry | undefined> {
    const pending = reads.get(id);
    if (pending) return pending;
    const result = readEntry(id).finally(() => reads.delete(id));
    reads.set(id, result);
    return result;
  }

  async function readEntry(id: string): Promise<LocalSaveEntry | undefined> {
    const entry = getLocalSave(id);
    if (entry === undefined || !isUnread(entry)) return entry;
    const { game, file } = entry;
    // A file that was selected again since is read instead.
    const isCurrent = () => getLocalSave(id)?.file === file;
    try {
      const { identity, kept } = await readSave(game, file);
      if (!isCurrent()) return readEntry(id);
      const listed = store
        .getState()
        .entries.find(
          (x) => kept && x.id !== id && x.game === game && fileKey(x.file) === fileKey(kept),
        );
      const into = listed?.id ?? id;
      ids.set(file, into);
      if (kept) ids.set(kept, into);
      if (listed)
        store.setState((state) => ({ entries: state.entries.filter((x) => x.id !== id) }));
      updateEntry(into, {
        // A completed load provides a more precise identity than a metadata read.
        identity: getLocalSave(into)?.identity ?? identity,
        file: kept ?? file,
        kept: game === "eu4" ? kept !== null : null,
        problem: null,
      });
      return getLocalSave(into);
    } catch (error) {
      if (!isCurrent()) return readEntry(id);
      const missing = !(await isReadable(file));
      updateEntry(id, { problem: missing ? "missing" : "unreadable" });
      if (!missing) captureException(error, { tags: { msg: "campaign-identity" } });
      return getLocalSave(id);
    }
  }

  /** Check that the browser can still read a save before leaving the current one. */
  async function verify(id: string): Promise<LocalSaveProblem | null> {
    const entry = getLocalSave(id);
    if (!entry) return "missing";
    const problem = (await isReadable(entry.file)) ? null : "missing";
    if (getLocalSave(id)?.problem !== problem) updateEntry(id, { problem });
    return problem;
  }

  /** Record what a full parse read of a save. Only analysis reads the hash and the history. */
  function recordIdentity(
    id: string,
    identity: SaveIdentity,
    read: Partial<Pick<LocalSaveEntry, "hash" | "history">> = {},
  ): void {
    const known = getLocalSave(id);
    if (
      known?.identity?.playthroughId === identity.playthroughId &&
      sameDate(known.identity.date, identity.date) &&
      Object.keys(read).length === 0
    )
      return;
    updateEntry(id, { identity, problem: null, ...read });
  }

  return {
    register,
    add,
    /** Forget the entries of a campaign. */
    remove: (game: CampaignGame, playthroughId: PlaythroughId) =>
      store.setState((state) => ({
        entries: state.entries.filter(
          (x) => x.game !== game || x.identity?.playthroughId !== playthroughId,
        ),
      })),
    sourceFor: (file: File): Extract<OpenSave["source"], { kind: "local" }> => ({
      kind: "local",
      file,
      entryId: ids.get(file) ?? null,
    }),
    get: getLocalSave,
    entries: () => store.getState().entries,
    recordIdentity,
    /** Drop histories that this version of the app does not read, so analysis reads the saves. */
    dropHistory: (ids: readonly string[]) =>
      store.setState((state) => ({
        entries: state.entries.map((x) => (ids.includes(x.id) ? { ...x, history: null } : x)),
      })),
    read,
    verify,
    useEntries: () => useStore(store, (state) => state.entries),
    /** The entry of a file. Another entry can take over its save. */
    useEntryId: (file: File | null) => useStore(store, () => (file && ids.get(file)) ?? null),
  };
}

/** False for a file that is gone, locked, or written over since the browser got it. */
export async function isReadable(file: File): Promise<boolean> {
  try {
    await file.slice(0, 1).arrayBuffer();
    return true;
  } catch {
    return false;
  }
}

export type LocalSaveRegistry = ReturnType<typeof createLocalSaveRegistry>;

export const localSaveRegistry = createLocalSaveRegistry(readSave);

export function localSaveInput(game: CampaignGame, file: File): SaveGameInput {
  return { kind: game, data: { kind: "file", file } };
}
