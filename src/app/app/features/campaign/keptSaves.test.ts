import { afterEach, expect, it, vi } from "vitest";
import type { HistorySignature } from "@/wasm/wasm_eu4";
import {
  copyName,
  forgetCampaign,
  holdCopies,
  keepCopy,
  keepForever,
  keptSaves,
  parseCopyName,
  thinCopies,
} from "./keptSaves";
import type { PlaythroughId } from "./types";

const C = "campaign" as PlaythroughId;
const hash = "3/fGHRO0pBF5HkM+J2BVf2TmFDKTKhlE3Rn7T0AZ1Zk=";
const copy = {
  written: 1766000000123,
  date: "1502-03-01",
  hash,
  historySize: 456,
  size: 5_123_456,
  tag: "D01",
  country: "萨卢佐",
  name: "mp_Кастилия 1502.eu4",
};

/** Locks that are always granted, and those held now. */
function locks() {
  const held: { name: string }[] = [];
  return {
    query: async () => ({ held }),
    request: async (name: string, ...options: unknown[]) => {
      const lock = { name };
      held.push(lock);
      try {
        return await (options.at(-1) as () => unknown)();
      } finally {
        held.splice(held.indexOf(lock), 1);
      }
    },
  };
}

/** The private files of a browser with space for this many bytes. As Firefox, it writes what fits. */
function privateFiles(space = Infinity) {
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  const handleOf = (name: string) => ({
    kind: "file",
    name,
    getFile: async () => new File([files.get(name)!], name),
    createSyncAccessHandle: async () => ({
      truncate: () => files.set(name, new Uint8Array()),
      write(bytes: Uint8Array, { at }: { at: number }) {
        const part = bytes.slice(0, Math.max(space - at, 0));
        files.set(name, new Uint8Array([...files.get(name)!.slice(0, at), ...part]));
        return part.length;
      },
      flush: () => {},
      close: () => {},
    }),
  });
  const directory = {
    getDirectoryHandle: async () => directory,
    getFileHandle: async (name: string, options?: { create: boolean }) => {
      if (options?.create && !files.has(name)) files.set(name, new Uint8Array());
      return handleOf(name);
    },
    async *values() {
      for (const name of files.keys()) yield handleOf(name);
    },
    removeEntry: async (name: string) => {
      if (!files.delete(name)) throw new DOMException("", "NotFoundError");
    },
  };
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => directory }, locks: locks() });
  return files;
}
afterEach(() => vi.unstubAllGlobals());

const history = new Uint8Array([1, 2, 3]) as HistorySignature;
const keep = (save: Partial<typeof copy> = {}, byWatch = false) =>
  keepCopy(C, { ...copy, ...save }, history, new TextEncoder().encode("save"), { byWatch });
/** Delete what the watch kept by itself. */
const thinAll = () => thinCopies(C, (watched) => [...watched]);
const keptHashes = async () => (await keptSaves(C)).map((x) => x.hash);

it("finds what a copy is of in its name", () => {
  expect(parseCopyName(copyName(copy), copy.size)).toEqual(copy);
});

it("keeps the parts apart when the save's text has separators", () => {
  const name = copyName({ ...copy, country: "A/B~C", name: `${"long ".repeat(60)}..\\~1.eu4` });
  expect(name).not.toMatch(/[/\\]/);
  const parsed = parseCopyName(name, copy.size);
  expect(parsed).toMatchObject({ date: copy.date, country: "A_B_C" });
  expect(parsed?.name).toMatch(/__1\.eu4$/);
});

it("takes a file that was cut short for no copy", () => {
  expect(parseCopyName(copyName(copy), copy.size - 1)).toBeNull();
});

it("leaves nothing of a copy that the browser wrote only in part", async () => {
  const files = privateFiles(history.length + 2);
  await expect(keep()).rejects.toMatchObject({ name: "QuotaExceededError" });
  expect(files.size).toBe(0);
});

it("keeps a save once, under the name and time that it had first", async () => {
  const files = privateFiles();
  // One that was cut short is no copy.
  files.set(copyName({ ...copy, size: 9 }), new Uint8Array(1));
  const { copyName: first } = await keep();
  expect(await keep({ name: "mine.eu4", written: 1 })).toMatchObject({ copyName: first });

  const saves = await keptSaves(C);
  expect(saves).toMatchObject([{ copyName: first, hash, history, country: copy.country }]);
  expect(saves[0].file).toMatchObject({ name: copy.name, lastModified: copy.written });
  expect(await saves[0].file.text()).toBe("save");
});

it("deletes only copies that the watch kept, and the player neither gave nor uploaded", async () => {
  const files = privateFiles();
  const [given, uploaded, later] = ["a", "b", "c"].map((x) => x.padEnd(43, "A") + "=");
  await keep();
  await keep({}, true);
  for (const save of [given, uploaded, later]) await keep({ hash: save }, true);
  await keep({ hash: given });
  const names = new Map((await keptSaves(C)).map((x) => [x.hash, x.copyName]));
  await keepForever(C, [names.get(uploaded)!]);

  // This tab has the campaign open, and so has another one at first.
  holdCopies(C);
  const close = holdCopies(C);
  expect(await thinAll()).toBe(false);
  close();
  await Promise.resolve();
  expect(await thinCopies(C, () => null)).toBe(false);
  expect(await keptHashes()).toContain(later);
  expect(await thinAll()).toBe(true);
  expect(await keptHashes()).toEqual([hash, given, uploaded]);
  // No mark is left behind.
  expect(files.size).toBe(3);
});

it("forgets a campaign that another tab forgot, but reports one that stays", async () => {
  let name = "NotFoundError";
  const directory = {
    getDirectoryHandle: async () => directory,
    removeEntry: async () => Promise.reject(new DOMException("", name)),
  };
  vi.stubGlobal("navigator", {
    storage: { getDirectory: async () => directory },
    locks: locks(),
  });
  await forgetCampaign(C);
  name = "NoModificationAllowedError";
  await expect(forgetCampaign(C)).rejects.toMatchObject({ name });
});

it("has nothing to delete of a campaign without copies", async () => {
  const directory = {
    getDirectoryHandle: async () => Promise.reject(new DOMException("", "NotFoundError")),
  };
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => directory }, locks: locks() });
  expect(await thinAll()).toBe(true);
});
