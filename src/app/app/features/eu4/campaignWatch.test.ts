import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  worker: { eu4Reparse: vi.fn(), eu4GetCountries: vi.fn(async () => []) },
  importWrite: vi.fn(),
  readUploads: vi.fn(),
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
  analyzeEu4Campaign: (...args: unknown[]) => mocks.readUploads(...args),
  importEu4Write: (...args: unknown[]) => mocks.importWrite(...args),
}));
vi.mock("./store", () => ({ useEu4Context: () => null }));
vi.mock("@/features/campaign/CampaignProvider", () => ({ useCampaignNavigation: () => null }));
vi.mock("@/lib/toast", () => ({ toast: { info: vi.fn() } }));
vi.mock("@/lib/events", () => ({ emitEvent: () => {} }));
vi.mock("@/lib/captureException", () => ({ captureException: () => {} }));
import { analysisAdmission } from "@/features/campaign/analysis/admission";
import { localSaveRegistry } from "@/features/campaign/localSaves";
import type { LocalSaveRef, OpenSave } from "@/features/campaign/types";
import { fileVersion } from "@/features/campaign/types";
import type { Eu4SnapshotDescriptor } from "./analysis/analysisTypes";
import { readEu4Uploads } from "./analysis/analyzeSaves";
import { useEu4History } from "./analysis/store";
import { readWrite, startWatching, stopWatching, useEu4Watch } from "./campaignWatch";
import type { Eu4Store } from "./store";

const descriptor = (id: string, dateSort: number) =>
  ({ id, campaignId: "c", dateSort }) as Eu4SnapshotDescriptor;

/** The game's file: what the next read gets, or a failure. */
let file: () => Promise<File>;
const handle = { getFile: () => file() } as unknown as FileSystemFileHandle;
/** The file version that the viewer shows, and its input. */
let shown: ReturnType<typeof fileVersion> | null;
let shownInput: unknown;
const store = {
  getState: () => ({
    save: { fileVersion: shown, input: shownInput },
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
  shownInput = entry.ref;
  const open = {
    playthroughId: "c",
    source: { kind: "local", entryId: entry.id, ref: entry.ref, fileVersion: shown },
  } as unknown as OpenSave;
  await startWatching(open);
  const context = { store, open, opening: null };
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

it("starts a watch run at the point that analysis read before the watch", async () => {
  const { entry, poll } = await watch();
  writes(2);
  mocks.worker.eu4Reparse.mockResolvedValue({ kind: "replaced" });
  useEu4History.getState().add([descriptor("a", 15100101)], {
    [entry.id]: { snapshotId: "a", version: { size: 1, lastModified: 2 } },
  });
  await poll();
  const first = useEu4Watch.getState().watching!.watch;
  expect(useEu4History.getState().points.a.watch).toBe(first);

  // A second run on the same file starts at that point too.
  stopWatching();
  const again = await watch();
  await again.poll();
  const second = useEu4Watch.getState().watching!.watch;
  expect(second).not.toBe(first);
  expect(useEu4History.getState().points.a.watch).toBe(second);
  expect(mocks.importWrite).not.toHaveBeenCalled();
});

it("keeps no figures while the campaign is paused", async () => {
  const { poll } = await watch();
  useEu4History.getState().pauseAnalysis("c");
  writes(2);
  mocks.worker.eu4Reparse.mockResolvedValue({
    kind: "updated",
    fileVersion: { size: 1, lastModified: 2 },
  });
  await poll();
  expect(mocks.worker.eu4Reparse).toHaveBeenCalledOnce();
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
  const { poll } = await watch();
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
  expect(watching()).toMatchObject({ unreadable: false, writing: true, lastWrite: 2 });
  expect(mocks.worker.eu4Reparse).toHaveBeenCalledOnce();
  expect(mocks.importWrite).toHaveBeenCalledOnce();

  // Its next write reads.
  writes(3);
  mocks.worker.eu4Reparse.mockResolvedValue({
    kind: "updated",
    fileVersion: { size: 1, lastModified: 3 },
  });
  mocks.importWrite.mockResolvedValue({ kind: "kept" });
  await poll();
  expect(watching()).toMatchObject({ writing: false, lastWrite: 3 });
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
  const access = { lost: false };
  const folder = {
    async *values() {
      if (access.lost) throw new DOMException("Denied", "NotAllowedError");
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
  await startWatching(open(), folder);
  mocks.worker.eu4Reparse.mockImplementation(async (_held, _handle, file: File) => ({
    kind: "updated",
    fileVersion: fileVersion(file),
  }));
  mocks.importWrite.mockResolvedValue({ kind: "kept" });
  const poll = () => readWrite(() => ({ store, open: open(), opening: null }));
  return { write, watching, poll, access };
}

it("says that a folder can't be read, and follows it again once it can", async () => {
  const { write, watching, poll, access } = await watchFolder();
  access.lost = true;
  await poll();
  expect(watching().unreadable).toBe(true);

  access.lost = false;
  write("autosave.eu4", "c", 20);
  await poll();
  expect(watching()).toMatchObject({ unreadable: false, name: "autosave.eu4" });
});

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
  expect(mocks.worker.eu4Reparse.mock.calls[0][0]).toMatchObject({ name: "mp.eu4" });
  expect(mocks.worker.eu4Reparse.mock.calls[0].slice(3)).toEqual(["c", true]);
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

it("reads the figures of a write between two batches of uploads, unless the first paused", async () => {
  const { poll } = await watch();
  mocks.worker.eu4Reparse.mockResolvedValue({ kind: "replaced" });
  const imports: string[] = [];
  /** As each import does, hold the lease, which throws while another import has it. */
  const importing = async (name: string, during = async () => {}) => {
    const lease = analysisAdmission().acquireImport();
    imports.push(name);
    await during();
    lease.release();
  };
  mocks.importWrite.mockImplementation(async () => {
    await importing("write");
    return { kind: "kept" };
  });
  /** The game writes the file during the first of two batches. */
  const read = async (lastModified: number, endBatch = () => {}) => {
    imports.length = 0;
    let polled: Promise<void> | undefined;
    const batches = [
      async () => {
        writes(lastModified);
        polled = poll();
        // Until the write waits for the batch.
        await new Promise((resolve) => setTimeout(resolve));
        endBatch();
      },
      async () => {},
    ];
    mocks.readUploads.mockImplementation(() => importing("uploads", batches.shift()));
    const next = () => (batches.length ? [{ saveId: "u", name: "u.eu4" }] : []);
    await readEu4Uploads("c", next, new AbortController().signal);
    await polled;
    return imports;
  };
  expect(await read(2)).toEqual(["uploads", "write", "uploads"]);
  expect(await read(3, () => useEu4History.getState().pauseAnalysis("c"))).toEqual(["uploads"]);
});

it("follows the game during a long import, and then reads the figures of the last write", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  const { poll } = await watch();
  mocks.worker.eu4Reparse.mockImplementation(async (_held, _handle, file: File) => ({
    kind: "updated",
    fileVersion: fileVersion(file),
  }));
  mocks.importWrite.mockImplementation(async () => {
    if (lease.active()) return { kind: "busy" };
    return { kind: "kept" };
  });
  const lease = analysisAdmission().acquireImport();
  for (const lastModified of [2, 3]) {
    writes(lastModified);
    const polled = poll();
    await vi.advanceTimersByTimeAsync(5000);
    await polled;
    expect(shown?.lastModified).toBe(lastModified);
  }
  mocks.importWrite.mockClear();
  const polled = poll();
  lease.release();
  await polled;
  vi.useRealTimers();
  expect(mocks.importWrite).toHaveBeenCalledOnce();
  expect(mocks.importWrite.mock.calls[0][1]).toMatchObject({ lastModified: 3 });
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
  await startWatching(open, folder);
  mocks.importWrite.mockResolvedValue({ kind: "kept" });
  await readWrite(() => ({ store, open, opening: null }));
  expect(mocks.worker.eu4Reparse).not.toHaveBeenCalled();
  expect(mocks.importWrite.mock.calls[0].slice(0, 5)).toEqual([
    entry,
    dropped,
    "c",
    useEu4Watch.getState().watching!.watch,
    true,
  ]);
});

it("moves the watch to a newer save that the view fails on, and the view takes its next write", async () => {
  const { write, watching, poll } = await watchFolder();
  // The game still writes the autosave: its header reads, the full save does not.
  write("autosave.eu4", "c", 20);
  mocks.worker.eu4Reparse.mockRejectedValueOnce(Error("eof"));
  await poll();
  await poll();
  expect(watching()).toMatchObject({ name: "autosave.eu4" });
  expect(shownInput).toMatchObject({ name: "mp.eu4" });
  expect(mocks.importWrite.mock.lastCall?.[0]).toMatchObject({ name: "autosave.eu4" });
  expect(mocks.worker.eu4Reparse).toHaveBeenCalledOnce();

  write("autosave.eu4", "c", 21);
  await poll();
  expect(mocks.worker.eu4Reparse.mock.lastCall?.[0]).toMatchObject({ name: "mp.eu4" });
  expect(mocks.worker.eu4Reparse.mock.lastCall?.slice(3)).toEqual(["c", true]);
  expect(shownInput).toMatchObject({ name: "autosave.eu4" });
});

it("stops the view following once the player opens another save", async () => {
  const { write, watching, poll } = await watchFolder();
  write("autosave.eu4", "c", 20);
  await poll();
  expect(shownInput).toMatchObject({ name: "autosave.eu4" });

  const [other] = await localSaveRegistry.register("eu4", [
    { kind: "file", file: new File(["c"], "old.eu4") },
  ]);
  shownInput = other.ref;
  write("autosave.eu4", "c", 25);
  await poll();
  write("mp.eu4", "c", 30);
  await poll();
  expect(watching().name).toBe("mp.eu4");
  expect(mocks.importWrite).toHaveBeenCalledTimes(3);
  expect(mocks.worker.eu4Reparse).toHaveBeenCalledOnce();
  expect(shownInput).toBe(other.ref);
});

it("moves the watch to a newer save that a step to another save kept the view from", async () => {
  const { write, watching, poll } = await watchFolder();
  write("autosave.eu4", "c", 20);
  // The player steps to another save while the worker reads the autosave.
  mocks.worker.eu4Reparse.mockResolvedValueOnce({ kind: "replaced" });
  await poll();
  expect(watching().name).toBe("autosave.eu4");
  expect(shownInput).toMatchObject({ name: "mp.eu4" });
});
