import { beforeEach, expect, it, vi } from "vitest";
import type { WatchFolder } from "./watchFolder";

const mocks = vi.hoisted(() => ({
  worker: { eu4Follow: vi.fn(), eu4GetCountries: vi.fn(async () => []) },
  readSave: vi.fn(),
  stored: null as WatchFolder | null,
}));
vi.mock("@/features/campaign/reader", () => ({
  readSave: mocks.readSave,
  SaveParseError: class extends Error {},
}));
vi.mock("./worker/getEu4Worker", () => ({ getEu4Worker: () => mocks.worker }));
vi.mock("./watchFolder", () => ({
  writeWatchFolder: async (folder: WatchFolder) => (mocks.stored = folder),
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
import { holdMap, look, saveShown, startWatching, useEu4Watch } from "./campaignWatch";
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
  mocks.worker.eu4Follow
    .mockReset()
    .mockImplementation(async (_held, _file, proceed) => ((await proceed()) ? {} : null));
  // A file has its campaign as its contents. The game still writes a partial one.
  mocks.readSave.mockReset().mockImplementation(async (_game, file: File, wanted) => {
    const playthroughId = await file.text();
    if (playthroughId === "partial") throw new SaveParseError("eof");
    const identity = { playthroughId, date: { year: 1500, month: 1, day: 1 } };
    if (wanted && playthroughId !== wanted) return { identity, kept: null };
    const copy = new File([file], file.name, { lastModified: file.lastModified });
    copies.set(file.lastModified, copy);
    return { identity, kept: { file: copy, copyName: `${file.lastModified}` } };
  });
});

/** Watch a folder while a save of the campaign from before the watch is open. */
async function watchFolder() {
  const files = new Map<string, File>();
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
      for (const [name, file] of files) yield { kind: "file", name, getFile: async () => file };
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
  const looks = async () => {
    await look(context);
    vi.setSystemTime(Date.now() + 1000);
    await look(context);
  };
  return { write, looks, screen, show, context, listings: () => listings };
}

/** When the game wrote each listed save of the campaign. */
const listed = () =>
  campaignEntries(localSaveRegistry.entries(), "eu4", C).map((x) => x.file.lastModified);

it("lists each write of one file as its own save, which stays as it was", async () => {
  const { write, looks, screen } = await watchFolder();
  for (const time of [BEGUN + 1, BEGUN + 2]) {
    write("ironman.eu4", "c", time);
    await looks();
    expect(screen.file).toBe(copies.get(time));
  }
  expect(listed()).toEqual([10, BEGUN + 1, BEGUN + 2]);
  expect(localSaveRegistry.sourceFor(copies.get(BEGUN + 1)!).entryId).not.toBeNull();
  // A rotated autosave is the same write.
  write("old_autosave.eu4", "c", BEGUN + 1);
  await looks();
  expect(mocks.readSave).toHaveBeenCalledTimes(2);
});

it("reads the newest save first, and of older ones only those of the campaign", async () => {
  const { write, looks, screen, listings } = await watchFolder();
  write("a.eu4", "c", 1);
  write("b.eu4", "c", 20);
  write("other.eu4", "x", 5);
  await looks();
  expect(mocks.readSave.mock.calls.map(([, file]) => file.lastModified)).toEqual([20, 5, 1]);
  expect([...copies.keys()]).toEqual([20, 1]);
  // The game did not write these since the watch began, so the map stays.
  expect(screen.file.lastModified).toBe(10);
  expect(mocks.stored?.since).toBe(20);
  // One for each look, however many saves there are to read.
  expect(listings()).toBe(2);
});

it("keeps the save of another campaign, and leaves the map where it is", async () => {
  const { write, looks, screen } = await watchFolder();
  write("other.eu4", "x", BEGUN + 1);
  await looks();
  expect(copies.has(BEGUN + 1)).toBe(true);
  expect(listed()).toEqual([10]);
  expect(screen.file.lastModified).toBe(10);
});

it("waits for the rest of a save, and passes over a file that stays broken", async () => {
  const { write, looks, context } = await watchFolder();
  write("autosave.eu4", "partial", BEGUN + 1);
  expect(await look(context)).toBe(true);
  expect(mocks.readSave).not.toHaveBeenCalled();
  write("autosave.eu4", "c", BEGUN + 2);
  await looks();
  expect(listed()).toEqual([10, BEGUN + 2]);

  write("autosave.eu4", "partial", BEGUN + 3);
  await looks();
  expect(mocks.stored?.since).toBe(BEGUN + 3);
});

it("starts at the same place on the next page load until every save is kept", async () => {
  const { write, looks, context } = await watchFolder();
  // The file is locked, or the game writes over it while it is read.
  const file = write("autosave.eu4", "c", BEGUN + 1);
  const slice = vi.spyOn(file, "slice").mockImplementation(() => {
    throw new DOMException("locked", "NotReadableError");
  });
  mocks.readSave.mockRejectedValueOnce(new DOMException("locked", "NotReadableError"));
  await looks();
  expect(mocks.stored?.since).toBeNull();
  slice.mockRestore();
  // The file is fine, but the reader fails.
  mocks.readSave.mockRejectedValueOnce(new Error("no answer"));
  await look(context);
  expect(mocks.stored?.since).toBeNull();
  await looks();
  expect(mocks.stored?.since).toBe(BEGUN + 1);

  // The storage is full: the save is listed, but not kept.
  const full = write("autosave.eu4", "c", BEGUN + 2);
  mocks.readSave.mockResolvedValueOnce({
    identity: { playthroughId: C, date: { year: 1501, month: 1, day: 1 } },
    kept: null,
  });
  await looks();
  const { entryId } = localSaveRegistry.sourceFor(full);
  expect(localSaveRegistry.get(entryId!)).toMatchObject({ kept: false });
  expect(mocks.stored?.since).toBe(BEGUN + 1);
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
