import { expect, it, vi } from "vitest";
import { createLocalSaveRegistry } from "./localSaves";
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
  const ids = registry.register("eu5", files).map((entry) => entry.id);
  expect(new Set(ids).size).toBe(2);
  // The game renamed the first one.
  const again = registry.register("eu5", [files[1], save("older_autosave.eu5", 1)]);
  expect(again.map((entry) => entry.id)).toEqual(ids.toReversed());
});

it("uses the newly selected file to recover from an unreadable reference", async () => {
  const registry = createLocalSaveRegistry(async () => read());
  const oldFile = save("retry.eu5", 1);
  vi.spyOn(oldFile, "slice").mockImplementation(() => {
    throw new Error("File is gone");
  });
  const [entry] = registry.register("eu5", [oldFile]);
  expect(await registry.verify(entry.id)).toBe("missing");
  const newFile = save("retry.eu5", 1);
  const [selected] = registry.register("eu5", [newFile]);
  expect(selected).toMatchObject({ id: entry.id, file: newFile, problem: null });
  expect(await registry.verify(selected.id)).toBeNull();
});

it("reads an EU4 save from its copy, and keeps it again when it is selected again", async () => {
  const copies = [save("a.eu4", 1), save("a.eu4", 1)];
  const reader = vi.fn(async () => ({ identity: identity(), kept: copies.shift()! }));
  const registry = createLocalSaveRegistry(reader);
  const dropped = save("a.eu4", 1);
  const [{ id }] = registry.register("eu4", [dropped]);
  const [first, second] = copies;
  await registry.read(id);
  expect(registry.get(id)).toMatchObject({ file: first, kept: true });
  // The open save still finds its entry, by either file.
  expect(registry.sourceFor(dropped).entryId).toBe(id);
  expect(registry.sourceFor(first).entryId).toBe(id);

  await registry.read(id);
  expect(reader).toHaveBeenCalledTimes(1);
  // Its campaign was forgotten since, so it needs a new copy.
  registry.register("eu4", [save("a.eu4", 1)]);
  await registry.read(id);
  expect(registry.get(id)).toMatchObject({ file: second, kept: true });
});

it("lists a save once when it is selected again under another time", async () => {
  const copy = save("a.eu4", 1);
  const registry = createLocalSaveRegistry(async () => ({ identity: identity(), kept: copy }));
  const [first] = registry.add("eu4", [{ file: copy, identity: identity(), kept: true }]);
  const again = save("copy of a.eu4", 2);
  const [added] = registry.register("eu4", [again]);
  expect(await registry.read(added.id)).toMatchObject({ id: first.id, kept: true });
  expect(registry.entries()).toHaveLength(1);
  // A view that opened the later file finds the same entry.
  expect(registry.sourceFor(again).entryId).toBe(first.id);
});

it("lists a save that could not be kept", async () => {
  const registry = createLocalSaveRegistry(async () => read());
  const file = save("a.eu4", 1);
  const [{ id }] = registry.register("eu4", [file]);
  await registry.read(id);
  expect(registry.get(id)).toMatchObject({ file, kept: false, problem: null });
});

it("keeps the parsed campaign identity when a metadata read finishes later", async () => {
  const pending = Promise.withResolvers<SaveRead>();
  const registry = createLocalSaveRegistry(() => pending.promise);
  const [{ id }] = registry.register("eu5", [save("open.eu5", 1)]);
  const reading = registry.read(id);
  registry.recordIdentity(id, identity(1450));
  pending.resolve(read());
  await reading;
  expect(registry.get(id)?.identity).toEqual(identity(1450));
});

it("reports an unreadable header and retries after another selection", async () => {
  const reader = vi
    .fn()
    .mockRejectedValueOnce(new Error("Invalid header"))
    .mockResolvedValue(read());
  const registry = createLocalSaveRegistry(reader);
  const file = save("retry.eu5", 1);
  const [{ id }] = registry.register("eu5", [file]);
  await registry.read(id);
  expect(registry.get(id)?.problem).toBe("unreadable");
  registry.register("eu5", [file]);
  await registry.read(id);
  expect(registry.get(id)).toMatchObject({ identity: identity(), problem: null });
});
