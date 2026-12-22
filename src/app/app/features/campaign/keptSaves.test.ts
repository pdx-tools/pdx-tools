import { expect, it, vi } from "vitest";
import { copyName, forgetCampaign, keepCopy, keptSaves, parseCopyName } from "./keptSaves";
import type { PlaythroughId } from "./types";

const copy = {
  written: 1766000000123,
  date: "1502-03-01",
  size: 5_123_456,
  tag: "D01",
  country: "萨卢佐",
  name: "mp_Кастилия 1502.eu4",
};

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
  // The private files of Firefox, which has space for 3 more bytes.
  const files = new Map<string, Uint8Array>();
  const directory = {
    getDirectoryHandle: async () => directory,
    async *values() {},
    getFileHandle: async (name: string) => ({
      createSyncAccessHandle: async () => ({
        truncate: () => files.set(name, new Uint8Array()),
        write(bytes: Uint8Array) {
          files.set(name, bytes.slice(0, 3));
          return files.get(name)!.length;
        },
        flush: () => {},
        close: () => {},
      }),
    }),
    removeEntry: async (name: string) => files.delete(name),
  };
  vi.stubGlobal("navigator", {
    storage: { getDirectory: async () => directory },
    locks: { request: (_name: string, run: () => unknown) => run() },
  });
  const keeping = keepCopy("campaign" as PlaythroughId, copy, new Uint8Array(4));
  await expect(keeping).rejects.toMatchObject({ name: "QuotaExceededError" });
  expect(files.size).toBe(0);
});

it("lists a campaign with a past that it cannot read, which is analyzed again", async () => {
  const names = [copyName(copy), copyName({ ...copy, written: copy.written + 1 })];
  const files = new Map([
    ...names.map(
      (name) => [name, async () => new File([new Uint8Array(copy.size)], name)] as const,
    ),
    [`${names[0]}.past-v1`, async () => Promise.reject(new DOMException("", "NotReadableError"))],
    [`${names[1]}.past-v1`, async () => new File(["hash\nhistory"], "past")],
  ]);
  const directory = {
    getDirectoryHandle: async () => directory,
    async *values() {
      for (const [name, getFile] of files) yield { kind: "file", name, getFile };
    },
  };
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => directory } });
  const saves = await keptSaves("campaign" as PlaythroughId);
  expect(saves.map((x) => [x.copyName, x.past?.hash])).toEqual([
    [names[0], undefined],
    [names[1], "hash"],
  ]);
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
  await forgetCampaign("campaign" as PlaythroughId);
  name = "NoModificationAllowedError";
  await expect(forgetCampaign("campaign" as PlaythroughId)).rejects.toMatchObject({ name });
});
