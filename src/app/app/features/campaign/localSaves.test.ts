import { expect, it, vi } from "vitest";
import { createLocalSaveRegistry, isUnread } from "./localSaves";
import type { SaveRead } from "./reader";
import { toPlaythroughId } from "./types";
import type { SaveIdentity } from "./types";

const identity = (year = 1400): SaveIdentity => ({
  playthroughId: toPlaythroughId("campaign"),
  date: { year, month: 1, day: 1 },
});
const read = (year = 1400): SaveRead => ({ identity: identity(year), kept: null });
const save = (name: string, lastModified: number, text = "save") =>
  new File([text], name, { lastModified });

it("returns one entry for each write of the game, in selection order", async () => {
  const registry = createLocalSaveRegistry(async (_game, file) => read(Number(await file.text())));
  const add = async (...files: File[]) =>
    (await Promise.all(registry.register("eu5", files).map((x) => x.read))).map((x) => x!.id);
  const files = [save("autosave.eu5", 1, "1400"), save("autosave.eu5", 2, "1401")];
  const ids = await add(...files);
  expect(new Set(ids).size).toBe(2);
  // Analysis gives the hash of an EU5 save, and another selection does not take it.
  registry.recordIdentity(ids[0], identity(1400), "hash");
  // The game renamed the first one.
  const renamed = save("older_autosave.eu5", 1, "1400");
  expect(await add(files[1], renamed)).toEqual(ids.toReversed());
  expect(registry.sourceFor(renamed).entryId).toBe(ids[0]);
  expect(registry.get(ids[0])).toMatchObject({ file: renamed, hash: "hash" });
  // A save of another campaign can have the same size and time.
  const other = createLocalSaveRegistry(async (_game, file) => ({
    identity: { ...identity(), playthroughId: toPlaythroughId(await file.text()) },
    kept: null,
  }));
  const reads = other.register("eu5", [save("a.eu5", 1, "1400"), save("b.eu5", 1, "1402")]);
  await Promise.all(reads.map((x) => x.read));
  expect(other.entries()).toHaveLength(2);
});

it("uses the newly selected file to recover from an unreadable reference", async () => {
  const registry = createLocalSaveRegistry(async () => read());
  const oldFile = save("retry.eu5", 1);
  vi.spyOn(oldFile, "slice").mockImplementation(() => {
    throw new Error("File is gone");
  });
  const [{ entry, read: first }] = registry.register("eu5", [oldFile]);
  await first;
  expect(await registry.verify(entry.id)).toBe("missing");
  const newFile = save("retry.eu5", 1);
  const [selected] = registry.register("eu5", [newFile]);
  expect(selected.entry).toMatchObject({ id: entry.id, file: newFile, problem: null });
  expect(await registry.verify(entry.id)).toBeNull();
});

it("knows an EU4 save by its content, also when it is selected again", async () => {
  let full = false;
  const reader = vi.fn(async (_game: unknown, file: File) => {
    const hash = await file.text();
    const copy = { file: save(file.name, 1), copyName: `${hash} ${reader.mock.calls.length}` };
    return { identity: identity(), hash, kept: full ? null : copy };
  });
  const registry = createLocalSaveRegistry(reader);
  const file = save("autosave.eu4", 1, "aaa");
  // The second is from another folder.
  const files = [file, save("autosave.eu4", 1, "bbb")];
  const reads = [...registry.register("eu4", files), ...registry.register("eu4", [file])];
  const [first, other, same] = await Promise.all(reads.map((x) => x.read));
  expect(reader).toHaveBeenCalledTimes(2);
  expect(same).toBe(first);
  expect(registry.entries()).toEqual([first, other]);
  // The open save finds its entry by the file that was selected, and by its copy.
  for (const x of [file, first!.file]) expect(registry.sourceFor(x).entryId).toBe(first!.id);

  // Its campaign was forgotten since, so it needs a new copy.
  const again = save("copy of autosave.eu4", 2, "aaa");
  const [{ read: second }] = registry.register("eu4", [again]);
  expect(await second).toMatchObject({ id: first!.id, kept: "aaa 3" });
  expect(registry.sourceFor(again).entryId).toBe(first!.id);
  // Without space for another copy, it keeps the one that it has.
  full = true;
  const [{ read: third }] = registry.register("eu4", [save("autosave.eu4", 1, "aaa")]);
  expect(await third).toMatchObject({ id: first!.id, kept: "aaa 3" });
  expect(registry.entries()).toHaveLength(2);
});

it("renews an EU4 save whose read failed when its file is selected again", async () => {
  let fails = true;
  const registry = createLocalSaveRegistry(async (_game, file) => {
    if (fails) throw new Error("no memory");
    return { ...read(), hash: await file.text() };
  });
  const select = (text: string) => registry.register("eu4", [save("a.eu4", 1, text)])[0];
  vi.spyOn(console, "error").mockImplementation(() => {});
  const first = select("aaa");
  expect((await first.read)?.problem).toBe("unreadable");
  fails = false;
  // The second one is another file, as the first is not read yet.
  const [again, other] = [select("aaa"), select("bbb")];
  expect(await again.read).toMatchObject({ id: first.entry.id, problem: null, hash: "aaa" });
  expect((await other.read)?.id).not.toBe(first.entry.id);
  expect(registry.entries()).toHaveLength(2);
});

it("lists a save that could not be kept", async () => {
  const registry = createLocalSaveRegistry(async () => read());
  const file = save("a.eu4", 1);
  const [added] = registry.register("eu4", [file]);
  expect(await added.read).toMatchObject({ file, kept: false, problem: null });
});

it("still lists a save that did not load as one when the kept saves are listed again", () => {
  const registry = createLocalSaveRegistry(async () => read());
  const kept = () => [{ file: save("a.eu4", 1), identity: identity(), hash: "hash", kept: "copy" }];
  const [{ id }] = registry.add("eu4", kept());
  registry.parseFailed(id);
  expect(registry.add("eu4", kept())).toMatchObject([{ id, problem: "unreadable" }]);
});

it("keeps the parsed campaign identity when a metadata read finishes later", async () => {
  const pending = Promise.withResolvers<SaveRead>();
  const registry = createLocalSaveRegistry(() => pending.promise);
  const [{ entry, read: reading }] = registry.register("eu5", [save("open.eu5", 1)]);
  registry.recordIdentity(entry.id, identity(1450));
  pending.resolve(read());
  expect((await reading)?.identity).toEqual(identity(1450));
});

it("has no problem with a save that loads after its first read failed", async () => {
  const registry = createLocalSaveRegistry(vi.fn().mockRejectedValue(new Error("no answer")));
  const [{ entry, read: reading }] = registry.register("eu4", [save("open.eu4", 1)]);
  registry.recordIdentity(entry.id, identity());
  expect((await reading)?.problem).toBe("unreadable");
  registry.recordIdentity(entry.id, identity());
  const loaded = registry.get(entry.id)!;
  expect(loaded).toMatchObject({ problem: null, kept: false });
  expect(isUnread(loaded)).toBe(false);
});

it("reports an unreadable header and retries after another selection", async () => {
  const reader = vi
    .fn()
    .mockRejectedValueOnce(new Error("Invalid header"))
    .mockResolvedValue(read());
  const registry = createLocalSaveRegistry(reader);
  const file = save("retry.eu5", 1);
  expect((await registry.register("eu5", [file])[0].read)?.problem).toBe("unreadable");
  const [{ read: again }] = registry.register("eu5", [file]);
  expect(await again).toMatchObject({ identity: identity(), problem: null });
});
