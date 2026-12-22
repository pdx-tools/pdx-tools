import { createStore } from "zustand/vanilla";
import { useMemo } from "react";
import { useStore } from "zustand";
import { sameDate } from "@/features/timeline/date";
import type { HistorySignature } from "@/wasm/wasm_eu4";
import { captureException } from "@/lib/captureException";
import { readSave } from "./reader";
import type { SaveRead } from "./reader";
import { compareWritten } from "./keptSaves";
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
   * The name of the browser's own copy, which `file` then is. False when the
   * save could not be copied. Null until that is tried, and for a game
   * without copies.
   */
  kept: string | false | null;
  problem: LocalSaveProblem | null;
  /** The hash of its content, as an upload has it. Null until the save is read in full. */
  hash: string | null;
  /** What tells its line from others. Null until the save is read, and for a game without lines. */
  history: HistorySignature | null;
  /** Files selected together remain associated while their campaign identity is unknown. */
  batch: number;
}>;

/** A save that was read before, such as a kept one. */
export type KnownSave = Pick<LocalSaveEntry, "file" | "identity" | "kept"> &
  Partial<Pick<LocalSaveEntry, "hash" | "history">>;

/** A local save whose campaign is known. */
export type CampaignEntry = LocalSaveEntry & { identity: SaveIdentity };

/** A selected file. */
export type Registered = Readonly<{
  entry: LocalSaveEntry;
  /**
   * The entry that has the save once it is read: another one, if the browser
   * had a copy of it from another time. Undefined if its campaign was
   * forgotten meanwhile. It never rejects.
   */
  read: Promise<LocalSaveEntry | undefined>;
}>;

type SaveContent = Pick<LocalSaveEntry, "file" | "identity" | "hash">;

/**
 * True for two files of one save. The read of an EU4 save gives its hash, and
 * one whose read failed is read again when its file is selected again. An EU5
 * save has no hash until analysis, so it is a file that was selected twice, or
 * one of a campaign that the game renamed.
 */
function isSameSave(known: LocalSaveEntry, { file, identity, hash }: SaveContent): boolean {
  const isEu4 = known.game === "eu4";
  if (isEu4 && hash !== null) return known.hash === hash;
  if (known.file.size !== file.size || known.file.lastModified !== file.lastModified) return false;
  const isSameName = known.file.name === file.name;
  if (isEu4) return isSameName && known.hash === null && known.kept !== null;
  const campaign = identity?.playthroughId ?? null;
  return isSameName || (campaign !== null && campaign === known.identity?.playthroughId);
}

/** True while a file has no identity, or no copy was tried of a save that gets one. */
export function isUnread({ game, identity, kept, problem }: LocalSaveEntry): boolean {
  return problem === null && (identity === null || (game === "eu4" && kept === null));
}

/** Keep local files and their metadata in one registry, which reads each file that is selected. */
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
  /** The reads that did not end yet, by entry. */
  const reads = new Map<string, Registered["read"]>();

  /** Add saves that were read, or renew the entries that hold them. */
  function add(game: CampaignGame, saves: readonly KnownSave[]): LocalSaveEntry[] {
    const state = store.getState();
    const batch = state.batch + 1;
    const entries = new Map(state.entries.map((entry) => [entry.id, entry]));
    const selected = saves.map(({ file, identity, kept, ...read }) => {
      const known = [...entries.values()].find(
        (x) =>
          x.id === ids.get(file) ||
          (x.game === game && isSameSave(x, { file, identity, hash: read.hash ?? null })),
      );
      const id = known?.id ?? `local-${nextId++}`;
      ids.set(file, id);
      const hash = read.hash ?? known?.hash ?? null;
      const history = read.history ?? known?.history ?? null;
      if (known && (reads.has(id) || (kept && known.kept && known.problem !== "missing"))) {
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

  /** Add files and read them in this order, each once. */
  function register(game: CampaignGame, files: readonly File[]): Registered[] {
    const selected = add(
      game,
      files.map((file) => ({ file, identity: null, kept: null })),
    );
    return selected.map((entry) => {
      const read = reads.get(entry.id) ?? readEntry(entry);
      reads.set(entry.id, read);
      return { entry, read };
    });
  }

  function updateEntry(id: string, update: Partial<LocalSaveEntry>) {
    store.setState((state) => ({
      entries: state.entries.map((entry) => (entry.id === id ? { ...entry, ...update } : entry)),
    }));
  }

  function getLocalSave(id: string): LocalSaveEntry | undefined {
    return store.getState().entries.find((x) => x.id === id);
  }

  /** Read the campaign and date of an entry, and keep a copy of a save that gets one. */
  async function readEntry({ id, game, file }: LocalSaveEntry): Registered["read"] {
    const notKept: false | null = game === "eu4" ? false : null;
    let into = id;
    let update: Partial<LocalSaveEntry>;
    try {
      const { identity, kept, ...read } = await readSave(game, file);
      const save = {
        // A completed load provides a more precise identity than a metadata read.
        identity: getLocalSave(id)?.identity ?? identity,
        ...read,
        file: kept?.file ?? file,
        kept: kept?.copyName ?? notKept,
        problem: null,
      };
      const { entries } = store.getState();
      const content = { ...save, hash: read.hash ?? null };
      const listed = entries.find((x) => x.id !== id && x.game === game && isSameSave(x, content));
      if (listed) {
        into = listed.id;
        ids.set(file, into);
        store.setState({ entries: entries.filter((x) => x.id !== id) });
      }
      if (kept) ids.set(kept.file, into);
      // A new copy can replace one that another tab forgot.
      update = !kept && listed?.kept && listed.problem === null ? {} : save;
    } catch (error) {
      const missing = !(await isReadable(file));
      update = { kept: notKept, problem: missing ? "missing" : "unreadable" };
      if (!missing) captureException(error, { tags: { msg: "campaign-identity" } });
    }
    reads.delete(id);
    updateEntry(into, update);
    return getLocalSave(into);
  }

  /** Check that the browser can still read a save before leaving the current one. */
  async function verify(id: string): Promise<LocalSaveProblem | null> {
    const entry = getLocalSave(id);
    if (!entry) return "missing";
    const problem = (await isReadable(entry.file)) ? null : "missing";
    if (getLocalSave(id)?.problem !== problem) updateEntry(id, { problem });
    return problem;
  }

  /** A full parse failed on the save. Opening it tries again. */
  const parseFailed = (id: string) => updateEntry(id, { problem: "unreadable" });

  /** Record what a full parse read of a save, which has no problem then. The hash comes from analysis. */
  function recordIdentity(id: string, identity: SaveIdentity, hash?: string): void {
    const known = getLocalSave(id);
    if (
      known?.problem === null &&
      known.identity?.playthroughId === identity.playthroughId &&
      sameDate(known.identity.date, identity.date) &&
      (hash === undefined || hash === known.hash)
    )
      return;
    updateEntry(id, { identity, problem: null, ...(hash !== undefined && { hash }) });
  }

  return {
    register,
    add,
    /** Forget the entries of a campaign, or some of them. */
    remove: (game: CampaignGame, playthroughId: PlaythroughId, ids?: ReadonlySet<string>) =>
      store.setState((state) => ({
        entries: state.entries.filter(
          (x) =>
            x.game !== game ||
            x.identity?.playthroughId !== playthroughId ||
            (ids && !ids.has(x.id)),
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
    parseFailed,
    verify,
    useEntries: () => useStore(store, (state) => state.entries),
    /**
     * The local saves of a campaign as the game wrote them, the last one last,
     * also those that the campaign list shows as their upload. A file whose
     * campaign is not read yet is not one of them.
     */
    useCampaign: (game: CampaignGame, playthroughId: PlaythroughId | null) => {
      const entries = useStore(store, (state) => state.entries);
      return useMemo(
        () => campaignEntries(entries, game, playthroughId),
        [entries, game, playthroughId],
      );
    },
    /** The entry of a file. Another entry can take over its save. */
    useEntryId: (file: File | null) => useStore(store, () => (file && ids.get(file)) ?? null),
  };
}

export function campaignEntries(
  entries: readonly LocalSaveEntry[],
  game: CampaignGame,
  playthroughId: PlaythroughId | null,
): CampaignEntry[] {
  return entries
    .flatMap(({ identity, ...x }) =>
      x.game === game && identity !== null && identity.playthroughId === playthroughId
        ? [{ ...x, identity }]
        : [],
    )
    .sort(compareWritten);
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
