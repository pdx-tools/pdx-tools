import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  worker: { eu4Reparse: vi.fn(), eu4GetCountries: vi.fn(async () => []) },
  importWrite: vi.fn(),
  /** The campaign of a file's contents; a save that the game still writes throws. */
  readIdentity: vi.fn(async (_game: string, file: File) => {
    const text = await file.text();
    if (text === "partial") throw new Error("eof");
    return { playthroughId: text, date: { year: 1500, month: 1, day: 1 } };
  }),
}));
vi.mock("@/features/campaign/reader", () => ({
  readSaveIdentity: (game: string, file: File) => mocks.readIdentity(game, file),
}));
vi.mock("./worker/getEu4Worker", () => ({ getEu4Worker: () => mocks.worker }));
vi.mock("./analysis/analyzeCampaign", () => ({
  importEu4Write: (...args: unknown[]) => mocks.importWrite(...args),
}));
vi.mock("./store", () => ({ useEu4Context: () => null }));
vi.mock("@/features/campaign/CampaignProvider", () => ({ useCampaignNavigation: () => null }));
vi.mock("@/features/campaign/analysis/useIsCampaignAnalysisEnabled", () => ({
  useIsCampaignAnalysisEnabled: () => true,
}));
vi.mock("@/features/campaign/analysis/useCampaignStore", () => ({ keepDurable: async () => true }));
vi.mock("@/lib/toast", () => ({ toast: { info: vi.fn() } }));
vi.mock("@/lib/events", () => ({ emitEvent: () => {} }));
vi.mock("@/lib/captureException", () => ({ captureException: () => {} }));
import { localSaveRegistry } from "@/features/campaign/localSaves";
import type { LocalSaveRef, OpenSave } from "@/features/campaign/types";
import { fileVersion } from "@/features/campaign/types";
import { watchedWriteImporter } from "@/features/campaign/analysis/watchedWrite";
import type { Eu4Snapshot, Eu4SnapshotDescriptor } from "./analysis/analysisTypes";
import { useEu4History } from "./analysis/store";
import { readWrite, startWatching, stopWatching, useEu4Watch } from "./campaignWatch";
import type { Eu4Store } from "./store";

const descriptor = (id: string, dateSort: number) =>
  ({ id, campaignId: "c", dateSort }) as Eu4SnapshotDescriptor;
const snapshot = (id: string, dateSort: number) =>
  ({ descriptor: descriptor(id, dateSort), data: new Uint8Array([1]) }) as unknown as Eu4Snapshot;

/** The game's file: what the next read gets, or a failure. */
let file: () => Promise<File>;
const handle = { getFile: () => file() } as unknown as FileSystemFileHandle;
/** The file version that the viewer shows, and its input. */
let shown: ReturnType<typeof fileVersion> | null;
let shownInput: unknown;
const store = {
  getState: () => ({
    save: { fileVersion: shown },
    actions: {
      updateSave: async (x: { fileVersion: typeof shown; input: unknown }) => {
        shown = x.fileVersion;
        shownInput = x.input;
      },
    },
  }),
} as unknown as Eu4Store;

/** Watch the file as the player opened it, and return a poll of it. */
async function watch() {
  const opened = new File(["1500"], "autosave.eu4", { lastModified: 1 });
  const [entry] = await localSaveRegistry.register("eu4", [
    { kind: "handle", name: "autosave.eu4", file: handle },
  ]);
  shown = fileVersion(opened);
  const open = {
    playthroughId: "c",
    source: { kind: "local", entryId: entry.id, ref: entry.ref, fileVersion: shown },
  } as unknown as OpenSave;
  await startWatching(open, true);
  const context = { store, open, opening: null, keepFigures: true };
  return { entry, poll: () => readWrite(() => context) };
}

/** The game wrote the file again, at this time. */
const writes = (lastModified: number) => {
  file = async () => new File([String(lastModified)], "autosave.eu4", { lastModified });
};

beforeEach(() => {
  useEu4History.getState().removeSnapshots();
  useEu4History.setState({ pausedCampaigns: {} });
  mocks.worker.eu4Reparse.mockReset();
  mocks.importWrite.mockReset();
  mocks.readIdentity.mockClear();
});

it("keeps a write from the viewer's parse, without parsing it again", async () => {
  const analysis = {
    claim: () => {},
    generation: () => 1,
    signal: () => new AbortController().signal,
    append: vi.fn(async (_generation: number, output: Eu4Snapshot) => ({
      descriptor: output.descriptor,
      duplicate: false,
    })),
    remove: vi.fn(async (_ids: string[]) => {}),
  };
  const parse = vi.fn();
  mocks.importWrite.mockImplementation(
    watchedWriteImporter({
      history: useEu4History,
      analysis,
      parser: { refuse: () => null, start: parse, parse, peakBytes: () => 0 },
    }),
  );
  const { poll } = await watch();

  writes(2);
  const parsed = snapshot("d", 15050101);
  mocks.worker.eu4Reparse.mockResolvedValue({ kind: "updated", fileVersion: {}, snapshot: parsed });
  await poll();
  expect(mocks.worker.eu4Reparse).toHaveBeenCalledOnce();
  expect(analysis.append).toHaveBeenCalledWith(1, parsed, expect.anything(), undefined);
  expect(parse).not.toHaveBeenCalled();
  const state = useEu4History.getState();
  expect(state.snapshots.map((x) => x.id)).toEqual(["d"]);
  expect(state.points.d.watch).toBe(useEu4Watch.getState().watching?.watch);
});

it("keeps the viewer's parse while another import runs, and tries again with it", async () => {
  const { poll } = await watch();
  writes(2);
  const parsed = snapshot("d", 15050101);
  mocks.worker.eu4Reparse.mockResolvedValue({
    kind: "updated",
    fileVersion: { size: 1, lastModified: 2 },
    snapshot: parsed,
  });
  mocks.importWrite.mockResolvedValueOnce({ kind: "busy" }).mockResolvedValueOnce({ kind: "kept" });
  await poll();
  await poll();
  expect(mocks.worker.eu4Reparse).toHaveBeenCalledOnce();
  expect(mocks.importWrite).toHaveBeenCalledTimes(2);
  expect(mocks.importWrite.mock.calls[1][5]).toBe(parsed);
});

it("asks the viewer's parse for no figures while the campaign is paused", async () => {
  const { poll } = await watch();
  useEu4History.getState().pauseAnalysis("c");
  writes(2);
  mocks.worker.eu4Reparse.mockResolvedValue({
    kind: "updated",
    fileVersion: { size: 1, lastModified: 2 },
    snapshot: null,
  });
  await poll();
  expect(mocks.worker.eu4Reparse).toHaveBeenCalledWith(handle, expect.any(File), "c", false, false);
  expect(mocks.importWrite).not.toHaveBeenCalled();
});

it("stops watching when the file holds another campaign", async () => {
  const { poll } = await watch();
  writes(2);
  mocks.worker.eu4Reparse.mockResolvedValue({ kind: "otherCampaign" });
  await poll();
  expect(useEu4Watch.getState().watching).toBeNull();
  expect(mocks.importWrite).not.toHaveBeenCalled();
});

it("waits for a file that can't be read or is being written, and reads its next write", async () => {
  const { entry } = await watch();
  const poll = () =>
    readWrite(() => ({
      store,
      open: {
        playthroughId: "c",
        source: { kind: "local", entryId: entry.id, ref: entry.ref, fileVersion: shown },
      } as unknown as OpenSave,
      opening: null,
      keepFigures: true,
    }));
  const watching = () => useEu4Watch.getState().watching!;

  file = () => Promise.reject(new DOMException("gone", "NotFoundError"));
  await poll();
  expect(watching().unreadable).toBe(true);

  // The game writes the file: the view and analysis fail on it, and are not asked again.
  writes(2);
  mocks.worker.eu4Reparse.mockRejectedValue(Error("eof"));
  mocks.importWrite.mockResolvedValue({ kind: "failed", error: "eof" });
  await poll();
  await poll();
  expect(watching()).toMatchObject({ unreadable: false, writing: true });
  expect(mocks.worker.eu4Reparse).toHaveBeenCalledOnce();
  expect(mocks.importWrite).toHaveBeenCalledOnce();

  // Its next write reads.
  writes(3);
  mocks.worker.eu4Reparse.mockResolvedValue({
    kind: "updated",
    fileVersion: { size: 1, lastModified: 3 },
    snapshot: null,
  });
  mocks.importWrite.mockResolvedValue({ kind: "kept" });
  await poll();
  expect(watching().writing).toBe(false);
  expect(mocks.importWrite).toHaveBeenCalledTimes(2);
});

/** A save folder whose files hold the campaign that they name, written at a time. */
async function watchFolder() {
  const files = new Map<string, File>();
  const write = (name: string, campaign: string, lastModified: number) =>
    files.set(name, new File([campaign], name, { lastModified }));
  const handleOf = (name: string) =>
    ({
      kind: "file",
      name,
      getFile: async () => files.get(name)!,
      isSameEntry: async (other: FileSystemFileHandle) => other.name === name,
    }) as unknown as FileSystemFileHandle;
  const folder = {
    async *values() {
      for (const name of files.keys()) yield handleOf(name);
    },
  } as unknown as FileSystemDirectoryHandle;

  write("mp.eu4", "c", 10);
  // A save from before the watch is not followed.
  write("autosave.eu4", "c", 12);
  const [entry] = await localSaveRegistry.register("eu4", [
    { kind: "handle", name: "mp.eu4", file: handleOf("mp.eu4") },
  ]);
  shown = fileVersion(files.get("mp.eu4")!);
  const watching = () => useEu4Watch.getState().watching!;
  // The open save is the store's input, as in the app.
  shownInput = entry.ref;
  const open = () =>
    ({
      playthroughId: "c",
      source: localSaveRegistry.sourceFor("eu4", shownInput as LocalSaveRef, shown),
    }) as unknown as OpenSave;
  await startWatching(open(), true, folder);
  mocks.worker.eu4Reparse.mockImplementation(async (_handle, file: File) => ({
    kind: "updated",
    fileVersion: fileVersion(file),
    snapshot: null,
  }));
  mocks.importWrite.mockResolvedValue({ kind: "kept" });
  const poll = () => readWrite(() => ({ store, open: open(), opening: null, keepFigures: true }));
  return { write, watching, poll };
}

it("moves the open save to the newest save of the campaign in its folder", async () => {
  const { write, watching, poll } = await watchFolder();
  await poll();
  expect(mocks.worker.eu4Reparse).not.toHaveBeenCalled();

  // The newest save of the campaign wins, and a save of another game is read once.
  write("mp.eu4", "c", 15);
  write("autosave.eu4", "c", 20);
  write("other.eu4", "x", 30);
  await poll();
  // The move keeps its figures in the same poll.
  expect(mocks.importWrite.mock.lastCall?.[0]).toMatchObject({ name: "autosave.eu4" });
  await poll();
  expect(mocks.worker.eu4Reparse).toHaveBeenCalledOnce();
  expect(mocks.worker.eu4Reparse.mock.calls[0].slice(2)).toEqual(["c", true, true]);
  expect(watching().name).toBe("autosave.eu4");
  expect(shownInput).toMatchObject({ kind: "handle", name: "autosave.eu4" });
  expect(mocks.readIdentity.mock.calls.filter(([, f]) => f.name === "other.eu4")).toHaveLength(1);
});

it("reads a save of the folder again when the game writes the rest of it", async () => {
  const { write, watching, poll } = await watchFolder();
  write("autosave.eu4", "partial", 20);
  await poll();
  await poll();
  expect(mocks.worker.eu4Reparse).not.toHaveBeenCalled();
  write("autosave.eu4", "c", 21);
  await poll();
  expect(watching().name).toBe("autosave.eu4");
});

it("does not move the open save once the player stops the watch", async () => {
  const { write, poll } = await watchFolder();
  write("autosave.eu4", "c", 20);
  mocks.readIdentity.mockImplementationOnce(async () => {
    stopWatching();
    return { playthroughId: "c", date: { year: 1500, month: 1, day: 1 } };
  });
  await poll();
  expect(mocks.worker.eu4Reparse).not.toHaveBeenCalled();
});

it("keeps reading the figures of a write that the view failed on", async () => {
  const { poll } = await watch();
  writes(2);
  mocks.worker.eu4Reparse.mockRejectedValue(Error("oom"));
  mocks.importWrite.mockResolvedValueOnce({ kind: "busy" }).mockResolvedValueOnce({ kind: "kept" });
  await poll();
  await poll();
  expect(mocks.worker.eu4Reparse).toHaveBeenCalledOnce();
  expect(mocks.importWrite).toHaveBeenCalledTimes(2);
});

it("reads the figures of a dropped file that starts a folder watch", async () => {
  const dropped = new File(["c"], "ita2.eu4", { lastModified: 5 });
  const [entry] = await localSaveRegistry.register("eu4", [{ kind: "file", file: dropped }]);
  shown = fileVersion(dropped);
  const open = {
    playthroughId: "c",
    source: { kind: "local", entryId: entry.id, ref: entry.ref, fileVersion: shown },
  } as unknown as OpenSave;
  const folder = { async *values() {} } as unknown as FileSystemDirectoryHandle;
  await startWatching(open, true, folder);
  mocks.importWrite.mockResolvedValue({ kind: "kept" });
  await readWrite(() => ({ store, open, opening: null, keepFigures: true }));
  expect(mocks.worker.eu4Reparse).not.toHaveBeenCalled();
  expect(mocks.importWrite.mock.calls[0].slice(0, 5)).toEqual([
    entry,
    dropped,
    "c",
    useEu4Watch.getState().watching!.watch,
    true,
  ]);
});

it("stays on the open file when the view fails on a newer save of the folder", async () => {
  const { write, watching, poll } = await watchFolder();
  write("autosave.eu4", "c", 20);
  mocks.worker.eu4Reparse.mockRejectedValueOnce(Error("oom"));
  await poll();
  expect(watching().name).toBe("mp.eu4");
  expect(shownInput).toMatchObject({ name: "mp.eu4" });
});
