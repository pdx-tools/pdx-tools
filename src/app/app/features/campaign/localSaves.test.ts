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
  // The game renamed the first one.
  const renamed = save("older_autosave.eu5", 1, "1400");
  expect(await add(files[1], renamed)).toEqual(ids.toReversed());
  expect(registry.sourceFor(renamed).entryId).toBe(ids[0]);
  expect(registry.get(ids[0])?.file).toBe(renamed);
  // A save of another campaign can have the same size and time.
  const other = createLocalSaveRegistry(async (_game, file) => ({
    identity: { ...identity(), playthroughId: toPlaythroughId(await file.text()) },
    kept: null,
  }));
  const reads = other.register("eu5", [save("a.eu5", 1, "1400"), save("b.eu5", 1, "1402")]);
  await Promise.all(reads.map((x) => x.read));
  expect(other.entries()).toHaveLength(2);
});

it("lists a save once whose copy has a shorter name", async () => {
  const name = `${"long".repeat(40)}.eu4`;
  const copy = { file: save(name.slice(-120), 1), copyName: "copy" };
  const registry = createLocalSaveRegistry(async () => ({
    identity: identity(),
    hash: "hash",
    kept: null,
  }));
  const [{ id }] = registry.add("eu4", [
    { file: copy.file, identity: identity(), hash: "hash", kept: "copy" },
  ]);
  // The storage is full by now, and the entry keeps its copy.
  const [{ read: again }] = registry.register("eu4", [save(name, 1)]);
  expect(await again).toMatchObject({ id, file: copy.file, kept: "copy" });
  expect(registry.entries()).toHaveLength(1);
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

it("reads an EU4 save from its copy, and keeps it again when it is selected again", async () => {
  const copies = [1, 2, 3].map((i) => ({ file: save("a.eu4", 1), copyName: `copy ${i}` }));
  const reader = vi.fn(async () => ({
    identity: identity(),
    kept: copies[reader.mock.calls.length - 1],
  }));
  const registry = createLocalSaveRegistry(reader);
  const dropped = save("a.eu4", 1);
  const [{ entry, read: first }] = registry.register("eu4", [dropped]);
  // One that is selected twice before it is read is read once.
  registry.register("eu4", [save("a.eu4", 1)]);
  expect(await first).toMatchObject({ id: entry.id, file: copies[0].file, kept: "copy 1" });
  expect(reader).toHaveBeenCalledTimes(1);
  // The open save still finds its entry, by either file.
  expect(registry.sourceFor(dropped).entryId).toBe(entry.id);
  expect(registry.sourceFor(copies[0].file).entryId).toBe(entry.id);

  // Its campaign was forgotten since, so it needs a new copy.
  const [{ read: second }] = registry.register("eu4", [save("a.eu4", 1)]);
  expect(await second).toMatchObject({ id: entry.id, file: copies[1].file, kept: "copy 2" });
  // Also when the game renamed it.
  const [{ read: third }] = registry.register("eu4", [save("old_a.eu4", 1)]);
  expect(await third).toMatchObject({ id: entry.id, file: copies[2].file, kept: "copy 3" });
});

it("lists a save once when it is selected again under another time", async () => {
  const kept = { file: save("a.eu4", 1), copyName: "copy" };
  const registry = createLocalSaveRegistry(async (_game, file) => ({
    identity: identity(),
    hash: await file.text(),
    kept,
  }));
  const known = { file: kept.file, identity: identity(), hash: "save", kept: kept.copyName };
  const [first] = registry.add("eu4", [known]);
  const again = save("copy of a.eu4", 2);
  const [{ read: added }] = registry.register("eu4", [again]);
  expect(await added).toMatchObject({ id: first.id, kept: "copy" });
  expect(registry.entries()).toHaveLength(1);
  // A view that opened the later file finds the same entry.
  expect(registry.sourceFor(again).entryId).toBe(first.id);
  // Another save of the campaign can have the same size and time.
  const [{ read: other }] = registry.register("eu4", [save("b.eu4", 1, "evas")]);
  expect((await other)?.id).not.toBe(first.id);
});

it("lists a save that could not be kept", async () => {
  const registry = createLocalSaveRegistry(async () => read());
  const file = save("a.eu4", 1);
  const [added] = registry.register("eu4", [file]);
  expect(await added.read).toMatchObject({ file, kept: false, problem: null });
});

it("still lists a save that did not load as one when the kept saves are listed again", () => {
  const registry = createLocalSaveRegistry(async () => read());
  const kept = () => [{ file: save("a.eu4", 1), identity: identity(), kept: "copy" }];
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
