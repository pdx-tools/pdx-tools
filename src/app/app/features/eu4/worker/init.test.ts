import { beforeEach, expect, it, vi } from "vitest";

vi.mock("./common", async () => {
  const { createWasmGame } = await import("@/lib/wasm");
  return { wasm: createWasmGame({} as never, "", "") };
});
vi.mock("./timeline", () => ({ resetTimelineCursor: () => {} }));
import { wasm } from "./common";
import { eu4Follow } from "./init";

/** The save on screen, as this thread got it, and as the page sends it. */
const file = () => new File(["1500"], "autosave.eu4", { lastModified: 1 });
const next = { kind: "remote", url: "/api/saves/next/file" } as const;
const reparse = vi.fn(() => {
  throw new Error("reparsed");
});

beforeEach(() => {
  reparse.mockClear();
  wasm.save = { reparse, free: () => {} } as never;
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

it("shows a newer autosave while the save on screen is open", async () => {
  await expect(eu4Follow(file(), written())).rejects.toThrow("reparsed");
});

it("keeps a save that opened before the call or while the autosave is read", async () => {
  // The player stepped to an upload before a stale watch asked.
  wasm.stash(new Uint8Array(), next);
  expect(await eu4Follow(file(), written())).toBeNull();

  wasm.stash(new Uint8Array(), { kind: "file", file: file() });
  const during = written(() => wasm.stash(new Uint8Array(), next));
  expect(await eu4Follow(file(), during)).toBeNull();
  expect(reparse).not.toHaveBeenCalled();
});
