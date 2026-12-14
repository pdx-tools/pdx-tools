import { beforeEach, expect, it, vi } from "vitest";

vi.mock("./common", async () => {
  const { createWasmGame } = await import("@/lib/wasm");
  return { wasm: createWasmGame({} as never, "", "") };
});
vi.mock("./timeline", () => ({ resetTimelineCursor: () => {} }));
import { wasm } from "./common";
import { eu4Reparse } from "./init";
import type { LocalSaveRef, PlaythroughId } from "@/features/campaign/types";

const handleOf = (name: string) =>
  ({
    kind: "file",
    name,
    isSameEntry: async (other: FileSystemFileHandle) => other.name === name,
  }) as unknown as FileSystemFileHandle;
/** The save that the player opened and the watch follows. */
const watched: LocalSaveRef = { kind: "handle", file: handleOf("mp.eu4"), name: "mp.eu4" };
const autosave = handleOf("autosave.eu4");
const next = { kind: "remote", url: "/api/saves/next/file" } as const;
const reparse = vi.fn(() => ({ kind: "otherCampaign" }));

beforeEach(() => {
  reparse.mockClear();
  wasm.save = { reparse, free: () => {} } as never;
  wasm.stash(new Uint8Array(), { kind: "handle", file: watched.file });
});

/** The autosave, whose read runs `during`. */
const written = (during = () => {}) =>
  ({
    arrayBuffer: async () => {
      during();
      return new ArrayBuffer(0);
    },
  }) as unknown as File;

it("reads a newer autosave of the campaign while the watched save is open", async () => {
  const result = await eu4Reparse(watched, autosave, written(), "c" as PlaythroughId, true);
  expect(result).toEqual({ kind: "otherCampaign" });
  expect(reparse).toHaveBeenCalledOnce();
});

it("keeps a save that opened before the call or while the autosave is read", async () => {
  // The player stepped to an upload before a stale watch asked.
  wasm.stash(new Uint8Array(), next);
  const before = await eu4Reparse(watched, autosave, written(), "c" as PlaythroughId, true);
  expect(before).toEqual({ kind: "replaced" });

  wasm.stash(new Uint8Array(), { kind: "handle", file: watched.file });
  const during = written(() => wasm.stash(new Uint8Array(), next));
  expect(await eu4Reparse(watched, autosave, during, "c" as PlaythroughId, true)).toEqual({
    kind: "replaced",
  });
  expect(reparse).not.toHaveBeenCalled();
});
