import { beforeEach, expect, it, vi } from "vitest";

vi.mock("./common", async () => {
  const { createWasmGame } = await import("@/lib/wasm");
  return { wasm: createWasmGame({} as never, "", "") };
});
import { wasm } from "./common";
import { eu4Follow, eu4UseCopy } from "./init";

/** The save on screen, as this thread got it, and as the page sends it. */
const file = () => new File(["1500"], "autosave.eu4", { lastModified: 1 });
const other = { kind: "remote", url: "/api/saves/next/file" } as const;
const free = vi.fn();
const open = { parse_next: vi.fn(() => ({ free })), free: () => {} };

beforeEach(() => {
  vi.clearAllMocks();
  wasm.save = open as never;
  wasm.stash(new Uint8Array(), { kind: "file", file: file() });
});

/** A newer autosave, whose read runs `during`. */
const written = (during = () => {}) =>
  ({
    arrayBuffer: async () => {
      during();
      return new ArrayBuffer(0);
    },
  }) as unknown as File;
const step = () => wasm.stash(new Uint8Array(), other);

it("keeps a save that opened before the call or while the autosave is read", async () => {
  // The player stepped to an upload before a stale watch asked.
  step();
  expect(await eu4Follow(file(), written(), async () => true)).toBeNull();
  wasm.stash(new Uint8Array(), { kind: "file", file: file() });
  expect(await eu4Follow(file(), written(step), async () => true)).toBeNull();
  expect(open.parse_next).not.toHaveBeenCalled();
});

it("asks after the parse whether the open save still gives way", async () => {
  const refusals = [
    // The Upload sheet opened.
    async () => false,
    async () => {
      step();
      return true;
    },
  ];
  for (const refuse of refusals) {
    expect(await eu4Follow(file(), written(), refuse)).toBeNull();
    expect(wasm.save).toBe(open);
  }
  expect(free).toHaveBeenCalledTimes(refusals.length);
});

it("reads the open save from its copy, whatever the time of that is", async () => {
  eu4UseCopy(file(), new File(["copy"], "a.eu4", { lastModified: 2 }));
  expect(new TextDecoder().decode(await wasm.viewData())).toBe("copy");
  // The page still names the save by the file that it opened.
  expect(wasm.holds(file())).toBe(true);
});
