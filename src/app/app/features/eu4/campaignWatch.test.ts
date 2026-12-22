import { beforeEach, expect, it, vi } from "vitest";
import type { WatchFolder } from "./watchFolder";

const mocks = vi.hoisted(() => ({
  worker: {
    eu4Follow: vi.fn(),
    eu4GetCountries: vi.fn(async () => []),
    // The saves are on one line.
    eu4SaveTree: async (histories: unknown[]) => histories.map((_, i) => (i > 0 ? i - 1 : null)),
  },
  thinCopies: vi.fn(),
  /** Names of the copies that the watch kept. */
  watched: new Set<string>(),
  collectSave: vi.fn(),
  write: vi.fn(async (folder: WatchFolder) => void (mocks.stored = folder)),
  stored: null as WatchFolder | null,
}));
vi.mock("@/features/campaign/reader", () => ({
  readSave: () => {},
  collectSave: mocks.collectSave,
  SaveParseError: class extends Error {},
}));
vi.mock("@/features/campaign/keptSaves", async (original) => ({
  ...(await original<object>()),
  thinCopies: mocks.thinCopies,
}));
vi.mock("./worker/getEu4Worker", () => ({ getEu4Worker: () => mocks.worker }));
vi.mock("./watchFolder", () => ({
  writeWatchFolder: mocks.write,
  advanceWatchFolder: async (folder: WatchFolder) => (mocks.stored = folder),
  forgetWatchFolder: async () => (mocks.stored = null),
}));
vi.mock("./store", () => ({ useEu4Context: () => null }));
vi.mock("@/features/campaign/CampaignProvider", () => ({ useCampaignNavigation: () => null }));
vi.mock("@/lib/events", () => ({ emitEvent: () => {} }));
vi.mock("@/lib/captureException", () => ({ captureException: () => {} }));
import { SaveParseError } from "@/features/campaign/reader";
import { campaignEntries, localSaveRegistry } from "@/features/campaign/localSaves";
import type { OpenSave, PlaythroughId } from "@/features/campaign/types";
import {
  holdMap,
  look,
  saveShown,
  startWatching,
  stopWatching,
  useEu4Watch,
} from "./campaignWatch";
import type { Eu4Store } from "./store";

const C = "c" as PlaythroughId;
const BEGUN = 1_000_000;

/** The browser's copy of each write that was read, by its time. */
const copies = new Map<number, File>();
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: BEGUN });
  vi.stubGlobal("navigator", { storage: { persist: async () => true } });
  for (const id of [C, "x" as PlaythroughId]) localSaveRegistry.remove("eu4", id);
  copies.clear();
  mocks.watched.clear();
  mocks.thinCopies.mockReset().mockImplementation(async (_id, choose) => {
    const chosen = choose(mocks.watched);
    for (const name of chosen ?? []) mocks.watched.delete(name);
    return chosen !== null;
  });
  mocks.worker.eu4Follow
    .mockReset()
    .mockImplementation(async (_held, _file, proceed) => ((await proceed()) ? {} : null));
  // A file has its campaign as its contents. The game still writes a partial one.
  mocks.collectSave.mockReset().mockImplementation(async (file: File, wanted) => {
    const playthroughId = await file.text();
    if (playthroughId === "partial") throw new SaveParseError("eof");
    const identity = { playthroughId, date: { year: 1500, month: 1, day: 1 } };
    if (wanted && playthroughId !== wanted) return null;
    const copy = new File([file], file.name, { lastModified: file.lastModified });
    copies.set(file.lastModified, copy);
    const kept = { file: copy, copyName: `${file.lastModified}` };
    mocks.watched.add(kept.copyName);
    return { identity, hash: `${file.lastModified}`, history: new Uint8Array(), kept };
  });
});

/** Watch a folder while a save of the campaign from before the watch is open. */
async function watchFolder() {
  /** The files by name, and null for one that the game has locked. */
  const files = new Map<string, File | null>();
  const write = (name: string, campaign: string, lastModified: number) => {
    const file = new File([campaign], name, { lastModified });
    files.set(name, file);
    return file;
  };
  let listings = 0;
  const folder = {
    name: "save games",
    async *values() {
      listings++;
      for (const [name, file] of files) {
        const getFile = async () =>
          file ?? Promise.reject(new DOMException("", "NotReadableError"));
        yield { kind: "file", name, getFile };
      }
    },
  } as unknown as FileSystemDirectoryHandle;

  /** The save on screen. */
  const screen = { file: new File(["c"], "open.eu4", { lastModified: 10 }) };
  const show = (file: File) => {
    screen.file = file;
    saveShown(context().open);
  };
  const date = { year: 1499, month: 1, day: 1 };
  localSaveRegistry.add("eu4", [
    { file: screen.file, identity: { playthroughId: C, date }, kept: "10" },
  ]);
  const store = {
    getState: () => ({
      actions: { updateSave: async ({ file }: { file: File }) => show(file) },
    }),
  } as unknown as Eu4Store;
  const context = () => ({
    store,
    open: { playthroughId: C, source: localSaveRegistry.sourceFor(screen.file) } as OpenSave,
    openKey: "local:open",
    opening: null as string | null,
  });
  show(screen.file);
  await startWatching(folder, C);
  /** Look twice, as a file is read once it stays as it is. */
  const looks = async (view = context) => {
    await look(view);
    vi.setSystemTime(Date.now() + 1000);
    await look(view);
  };
  return { files, write, looks, screen, show, context, listings: () => listings };
}

/** The names of the files that the next page load does not read again. */
const seen = () => [...mocks.stored!.seen].map((x) => x.split("~")[2]);
/** The names of the files that were read, in order. */
const read = () => mocks.collectSave.mock.calls.map(([file]) => file.name);

/** When the game wrote each listed save of the campaign. */
const listed = () =>
  campaignEntries(localSaveRegistry.entries(), "eu4", C).map((x) => x.file.lastModified);

it("does not watch a folder that it cannot store", async () => {
  stopWatching();
  mocks.write.mockRejectedValueOnce(new DOMException("", "QuotaExceededError"));
  await expect(watchFolder()).rejects.toThrow();
  expect(useEu4Watch.getState().watching).toBeNull();
});

it("lists each write of one file as its own save, which stays as it was", async () => {
  const { write, looks, screen } = await watchFolder();
  await looks();
  for (const time of [BEGUN + 1, BEGUN + 2]) {
    write("ironman.eu4", "c", time);
    await looks();
    expect(screen.file).toBe(copies.get(time));
  }
  expect(listed()).toEqual([10, BEGUN + 1, BEGUN + 2]);
  expect(localSaveRegistry.sourceFor(copies.get(BEGUN + 1)!).entryId).not.toBeNull();
});

it("reads the newest save first, and of older ones only those of the campaign", async () => {
  const { write, looks, screen, listings } = await watchFolder();
  write("a.eu4", "c", 1);
  write("b.eu4", "c", 20);
  write("other.eu4", "x", 5);
  await looks();
  expect(mocks.collectSave.mock.calls.map(([file]) => file.lastModified)).toEqual([20, 5, 1]);
  expect([...copies.keys()]).toEqual([20, 1]);
  // The game did not write these since the watch began, so the map stays.
  expect(screen.file.lastModified).toBe(10);
  expect(seen()).toEqual(["b.eu4", "other.eu4", "a.eu4"]);
  // One for each look, however many saves there are to read.
  expect(listings()).toBe(2);
});

it("reads each file that is new to the folder, whatever its time", async () => {
  const { write, looks, screen } = await watchFolder();
  // The clock of the PC was ahead.
  write("future.eu4", "x", BEGUN * 9);
  await looks();
  write("autosave.eu4", "x", BEGUN + 1);
  write("copied in.eu4", "c", 5);
  await looks();
  expect(read()).toEqual(["future.eu4", "autosave.eu4", "copied in.eu4"]);
  expect([...copies.keys()]).toEqual([BEGUN * 9, BEGUN + 1, 5]);
  expect(listed()).toEqual([5, 10]);
  expect(screen.file.lastModified).toBe(10);
});

it("does not read an autosave again that the game renames", async () => {
  const { files, write, looks } = await watchFolder();
  await looks();
  const rotate = () => {
    for (const [from, to] of [
      ["old_autosave.eu4", "older_autosave.eu4"],
      ["autosave.eu4", "old_autosave.eu4"],
    ]) {
      const file = files.get(from);
      if (file) write(to, "c", file.lastModified);
    }
  };
  for (const time of [1, 2, 3, 4]) {
    rotate();
    write("autosave.eu4", "c", BEGUN + time);
    await looks();
  }
  expect(read()).toEqual(Array(4).fill("autosave.eu4"));
  expect(seen().toSorted()).toEqual(["autosave.eu4", "old_autosave.eu4", "older_autosave.eu4"]);
});

it("waits for the rest of a save, and passes over a file that stays broken", async () => {
  const { write, looks, context } = await watchFolder();
  write("autosave.eu4", "partial", BEGUN + 1);
  expect(await look(context)).toBe(true);
  expect(mocks.collectSave).not.toHaveBeenCalled();
  write("autosave.eu4", "c", BEGUN + 2);
  await looks();
  expect(listed()).toEqual([10, BEGUN + 2]);

  write("autosave.eu4", "partial", BEGUN + 3);
  await looks();
  await looks();
  expect(mocks.collectSave).toHaveBeenCalledTimes(2);
  expect(seen()).toEqual(["autosave.eu4"]);
});

it("tries a file that it could not read again, and stores what it did with the others", async () => {
  const { write, looks, context } = await watchFolder();
  // The game has it locked.
  const locked = write("locked.eu4", "c", BEGUN + 1);
  const slice = vi.spyOn(locked, "slice").mockImplementation(() => {
    throw new DOMException("locked", "NotReadableError");
  });
  mocks.collectSave.mockRejectedValueOnce(new DOMException("locked", "NotReadableError"));
  write("a.eu4", "c", 2);
  await looks();
  expect(seen()).toEqual(["a.eu4"]);
  slice.mockRestore();
  // The file is fine, but the reader fails. Only a file that the game still writes is urgent.
  mocks.collectSave.mockRejectedValueOnce(new Error("no answer"));
  expect(await look(context)).toBe(false);
  expect(seen()).toEqual(["a.eu4"]);

  // The storage is full: the save is listed, and only the next page load tries again.
  mocks.collectSave.mockResolvedValueOnce({
    identity: { playthroughId: C, date: { year: 1501, month: 1, day: 1 } },
    kept: null,
  });
  await looks();
  const { entryId } = localSaveRegistry.sourceFor(locked);
  expect(localSaveRegistry.get(entryId!)).toMatchObject({ kept: false });
  expect(seen()).toEqual(["a.eu4"]);
  expect(mocks.collectSave).toHaveBeenCalledTimes(4);
});

it("reads a save on which the reader fails twice only", async () => {
  const { write, looks } = await watchFolder();
  mocks.collectSave.mockRejectedValue(new Error("out of memory"));
  write("huge.eu4", "c", BEGUN + 1);
  await looks();
  await looks();
  await looks();
  expect(read()).toEqual(["huge.eu4", "huge.eu4"]);
  // The next page load tries again.
  expect(seen()).toEqual([]);
});

it("ends a look when the view closes, and goes on for the watched campaign in another view", async () => {
  const { write, looks, context } = await watchFolder();
  write("a.eu4", "c", 1);
  write("b.eu4", "c", 3);
  write("other.eu4", "x", 2);
  await look(context);
  vi.setSystemTime(Date.now() + 1000);
  await look(() => (mocks.collectSave.mock.calls.length > 0 ? null : context()));
  expect(read()).toEqual(["b.eu4"]);
  const other = { ...context().open, playthroughId: "x" as PlaythroughId };
  await looks(() => ({ ...context(), open: other }));
  expect(read()).toEqual(["b.eu4", "other.eu4", "a.eu4"]);
  expect([...copies.keys()]).toEqual([3, 1]);
  expect(seen()).toHaveLength(3);
});

it("does not read a file again that was locked for a while", async () => {
  const { files, write, looks } = await watchFolder();
  const file = write("a.eu4", "c", 1);
  await looks();
  files.set("a.eu4", null);
  await looks();
  files.set("a.eu4", file);
  await looks();
  // The game renames it, and has the next one locked while it writes.
  write("old_a.eu4", "c", 1);
  files.set("a.eu4", null);
  await looks();
  expect(read()).toEqual(["a.eu4"]);
});

it("follows the game, but not while a save opens or the Upload sheet is open", async () => {
  const { write, looks, screen, context } = await watchFolder();
  write("autosave.eu4", "c", BEGUN + 1);
  const opening = () => ({ ...context(), opening: "local:other" });
  await look(opening);
  vi.setSystemTime(Date.now() + 1000);
  await look(opening);
  let release = () => {};
  // The step failed, so the map would catch up, but the player opens the sheet during the parse.
  mocks.worker.eu4Follow.mockImplementationOnce(async (_held, _file, proceed) => {
    release = holdMap();
    return (await proceed()) ? {} : null;
  });
  await looks();
  expect(screen.file.lastModified).toBe(10);
  release();
  await looks();
  expect(screen.file.lastModified).toBe(BEGUN + 1);
  expect(useEu4Watch.getState().watching?.followed).toBe(
    localSaveRegistry.sourceFor(screen.file).entryId,
  );
});

it("deletes older copies of its own, but not under the Upload sheet", async () => {
  const { write, looks, screen } = await watchFolder();
  const times = Array.from({ length: 16 }, (_, i) => BEGUN + 1 + i);
  const release = holdMap();
  for (const time of times) {
    write("autosave.eu4", "c", time);
    await looks();
  }
  expect(listed()).toEqual([10, ...times]);
  release();
  await looks();
  // The one that the player gave, the first of the next year, and the last 12.
  const left = [times[0], ...times.slice(4)];
  expect(listed()).toEqual([10, ...left]);
  expect([...mocks.watched]).toEqual(left.map(String));
  expect(screen.file.lastModified).toBe(times[15]);
});

it("follows only from a save that was the latest when it was put on screen", async () => {
  const { write, looks, screen, show } = await watchFolder();
  const [earlier] = localSaveRegistry.entries();
  write("autosave.eu4", "c", BEGUN + 1);
  await looks();
  // The player opens the earlier save, and later the latest one again.
  show(earlier.file);
  write("autosave.eu4", "c", BEGUN + 2);
  await looks();
  expect(screen.file.lastModified).toBe(10);
  show(copies.get(BEGUN + 2)!);
  write("autosave.eu4", "c", BEGUN + 3);
  await looks();
  expect(screen.file.lastModified).toBe(BEGUN + 3);
});

it("follows past a save that the parser fails on", async () => {
  const { write, looks, screen } = await watchFolder();
  mocks.worker.eu4Follow.mockRejectedValueOnce(new Error("bad gamestate"));
  write("autosave.eu4", "c", BEGUN + 1);
  await looks();
  await looks();
  expect(mocks.worker.eu4Follow).toHaveBeenCalledOnce();
  write("autosave.eu4", "c", BEGUN + 2);
  await looks();
  expect(screen.file.lastModified).toBe(BEGUN + 2);
});
