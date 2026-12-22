import { afterEach, expect, it, vi } from "vitest";
import type { HistorySignature } from "@/wasm/wasm_eu4";
import {
  copyName,
  forgetCampaign,
  forgetCopies,
  isByWatch,
  keepCopy,
  keptSaves,
  parseCopyName,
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
  byWatch: true,
  tag: "D01",
  country: "萨卢佐",
  name: "mp_Кастилия 1502.eu4",
};

/** The private files of a browser with space for this many bytes. As Firefox, it writes what fits. */
function privateFiles(space = Infinity) {
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  const handleOf = (name: string) => ({
    kind: "file",
    name,
    getFile: async () => new File([files.get(name)!], name),
    move: async (next: string) => {
      files.set(next, files.get(name)!);
      files.delete(name);
    },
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
    getFileHandle: async (name: string) => handleOf(name),
    async *values() {
      for (const name of files.keys()) yield handleOf(name);
    },
    removeEntry: async (name: string) => {
      if (!files.delete(name)) throw new DOMException("", "NotFoundError");
    },
  };
  vi.stubGlobal("navigator", {
    storage: { getDirectory: async () => directory },
    locks: { request: (_name: string, run: () => unknown) => run() },
  });
  return files;
}
afterEach(() => vi.unstubAllGlobals());

const history = new Uint8Array([1, 2, 3]) as HistorySignature;
const keep = (save: Partial<typeof copy> = {}) =>
  keepCopy(C, { ...copy, ...save }, history, new TextEncoder().encode("save"));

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

it("keeps a save once, which the watch no longer has as its own once the player gives it", async () => {
  const files = privateFiles();
  // One that was cut short is no copy.
  files.set(copyName(copy), new Uint8Array(1));
  const first = await keep();
  expect(isByWatch(first.copyName)).toBe(true);
  files.delete(copyName(copy));
  const given = await keep({ byWatch: false, name: "mine.eu4", written: 1 });
  expect(isByWatch(given.copyName)).toBe(false);
  expect(await keep()).toMatchObject({ copyName: given.copyName });
  await keep({ hash: hash.replace("3", "4") });

  const saves = await keptSaves(C);
  expect(saves).toHaveLength(2);
  const kept = saves.find((x) => x.hash === hash)!;
  expect(kept).toMatchObject({ copyName: given.copyName, history, country: copy.country });
  expect(kept.file).toMatchObject({ name: copy.name, lastModified: copy.written });
  expect(await kept.file.text()).toBe("save");

  // Another tab deleted one of them.
  await forgetCopies(C, ["gone", given.copyName]);
  expect((await keptSaves(C)).map((x) => x.hash)).toEqual([hash.replace("3", "4")]);
});

it("forgets a campaign that another tab forgot, but reports one that stays", async () => {
  let name = "NotFoundError";
  const directory = {
    getDirectoryHandle: async () => directory,
    removeEntry: async () => Promise.reject(new DOMException("", name)),
  };
  vi.stubGlobal("navigator", {
    storage: { getDirectory: async () => directory },
    locks: { request: (_name: string, run: () => unknown) => run() },
  });
  await forgetCampaign(C);
  name = "NoModificationAllowedError";
  await expect(forgetCampaign(C)).rejects.toMatchObject({ name });
});
