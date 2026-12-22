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

it("returns one entry for each write of the game, in selection order", () => {
  const registry = createLocalSaveRegistry(async () => read());
  const files = [save("autosave.eu5", 1), save("autosave.eu5", 2)];
  const ids = registry.register("eu5", files).map((x) => x.entry.id);
  expect(new Set(ids).size).toBe(2);
  const again = registry.register("eu5", [files[1], save("autosave.eu5", 1)]);
  expect(again.map((x) => x.entry.id)).toEqual(ids.toReversed());
  // One of another name can be another save, also with the same size and time.
  const [other] = registry.register("eu5", [save("other.eu5", 1, "evas")]);
  expect(ids).not.toContain(other.entry.id);
  expect(registry.entries()).toHaveLength(3);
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
  const copies = [1, 2].map((i) => ({ file: save("a.eu4", 1), copyName: `copy ${i}` }));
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
});

it("lists a save once when it is selected again under another time", async () => {
  const kept = { file: save("a.eu4", 1), copyName: "copy" };
  const registry = createLocalSaveRegistry(async () => ({ identity: identity(), kept }));
  const known = { file: kept.file, identity: identity(), kept: kept.copyName };
  const [first] = registry.add("eu4", [known]);
  const again = save("copy of a.eu4", 2);
  const [{ read: added }] = registry.register("eu4", [again]);
  expect(await added).toMatchObject({ id: first.id, kept: "copy" });
  expect(registry.entries()).toHaveLength(1);
  // A view that opened the later file finds the same entry.
  expect(registry.sourceFor(again).entryId).toBe(first.id);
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
