import { afterEach, expect, it, vi } from "vitest";
import type { KeptPoint } from "./campaignStore";
import { campaignStoreApi } from "./campaignStoreWorker";
import { Dir, fakeLocks } from "./fakePrivateFiles";
import { MEMORY_LIMIT_ERROR, SNAPSHOT_VERSION_ERROR } from "./session";
import type { AnalysisStore } from "./session";

/** The files whose writes the browser refuses, though its estimate had room. */
let full = (_name: string) => false;
const refused = (name: string) => full(name);
let root = new Dir(refused);
let quota = 1e9;
vi.stubGlobal("navigator", {
  storage: {
    getDirectory: async () => root,
    estimate: async () => ({ quota, usage: 0 }),
  },
  locks: fakeLocks(),
});
afterEach(() => {
  root = new Dir(refused);
  quota = 1e9;
  full = () => false;
});

/**
 * An analysis store whose snapshot of a point is its ID, ten bytes long. It
 * holds `limit` snapshots, and one whose ID starts with "old" is of another
 * version.
 */
function fakeStore() {
  const held = new Set<string>();
  const store = {
    append: (_generation: number, data: Uint8Array, limit: number) => {
      const id = new TextDecoder().decode(data).trim();
      if (id.startsWith("old")) throw Object.assign(Error(), { name: SNAPSHOT_VERSION_ERROR });
      if (held.size >= limit) throw Object.assign(Error(), { name: MEMORY_LIMIT_ERROR });
      held.add(id);
      return { descriptor: { id }, duplicate: false, memory: {} };
    },
    snapshot: (id: string) => {
      if (!held.has(id)) throw Error("not held");
      return { descriptor: { id }, data: new TextEncoder().encode(id.padEnd(10)) };
    },
    memory: () => ({ bufferBytes: 0 }),
  };
  return { store: store as unknown as AnalysisStore, held };
}

/** A tab whose analysis holds these points. */
function tab(...ids: string[]) {
  const { store, held } = fakeStore();
  for (const id of ids) held.add(id);
  return { api: campaignStoreApi(Promise.resolve(store), "eu4"), held };
}

const point = (id: string): KeptPoint => ({ id, name: `${id}.eu4`, watch: null });
const persist = (ids: string[], removed: string[] = []) => ({ points: ids.map(point), removed });
const folder = () => root.dirs.get("campaigns")?.dirs.get("eu4")?.dirs.get("c");
const files = () => [...(folder()?.files.keys() ?? [])].sort();

it("keeps its points between visits, and deletes those that it removed", async () => {
  const first = tab("a", "b");
  expect(await first.api.persist("c", persist(["a", "b"]))).toEqual({
    kept: ["a", "b"],
    full: false,
  });
  const second = tab("c");
  const restored = await second.api.restore(1, "c", 100);
  expect(restored.points).toEqual([point("a"), point("b")]);
  expect(restored.descriptors).toEqual([{ id: "a" }, { id: "b" }]);
  expect(second.held).toEqual(new Set(["a", "b", "c"]));

  await second.api.persist("c", persist(["c"], ["b"]));
  expect(files()).toEqual(["a.gz", "a.json", "c.gz", "c.json"]);
  const third = tab();
  await third.api.restore(1, "c", 100);
  expect(third.held).toEqual(new Set(["a", "c"]));
});

it("keeps after a Forget only the points written since", async () => {
  const one = tab("a");
  await one.api.persist("c", persist(["a"]));
  const two = tab();
  await two.api.restore(1, "c", 100);

  await one.api.forget("c");
  expect(folder()).toBeUndefined();
  // The other tab writes only its new point: one restored from the store is never written again.
  two.held.add("b");
  await two.api.persist("c", persist(["b"]));
  const three = tab();
  const restored = await three.api.restore(1, "c", 100);
  expect(restored.points.map((x) => x.id)).toEqual(["b"]);
});

it("deletes what it can't read: an earlier layout, another version, a half-written point", async () => {
  const first = tab("a", "old");
  await first.api.persist("c", persist(["a", "old"]));
  const dir = folder()!;
  // An index and a figures folder of the earlier layout, and a write cut short before its record.
  dir.files.set("index-a.json", new TextEncoder().encode("{}"));
  await dir.getDirectoryHandle("snap", { create: true });
  dir.files.set("cut.gz", new Uint8Array([1]));
  const second = tab();
  const restored = await second.api.restore(1, "c", 100);
  expect(restored.points.map((x) => x.id)).toEqual(["a"]);
  expect(files()).toEqual(["a.gz", "a.json"]);
  expect(dir.dirs.size).toBe(0);
});

it("leaves the points past the analysis bound on disk", async () => {
  await tab("a", "b", "c").api.persist("c", persist(["a", "b", "c"]));
  const small = tab();
  const restored = await small.api.restore(1, "c", 2);
  expect(restored).toMatchObject({ full: true, descriptors: [{ id: "a" }, { id: "b" }] });
  expect(files()).toHaveLength(6);
});

it("writes the points that fit in the browser's quota, and stops at the first that doesn't", async () => {
  const { api } = tab("a", "b", "c");
  // The snapshots compress to about 25 bytes each.
  quota = 50;
  expect(await api.persist("c", persist(["a", "b", "c"]))).toEqual({
    kept: ["a", "b"],
    full: true,
  });
  // The browser refuses a write that the estimate allowed: nothing is left of the point.
  quota = 1e9;
  full = (name) => name === "c.json";
  expect(await api.persist("c", persist(["c"]))).toEqual({ kept: [], full: true });
  expect(files()).toEqual(["a.gz", "a.json", "b.gz", "b.json"]);
});

it("makes no folder until there is a point to keep", async () => {
  await tab().api.persist("c", persist([], ["gone"]));
  await tab().api.restore(1, "c", 100);
  expect(root.dirs.has("campaigns")).toBe(false);
});
