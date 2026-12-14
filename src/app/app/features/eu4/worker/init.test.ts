import { expect, it, vi } from "vitest";

vi.mock("./common", async () => {
  const { createWasmGame } = await import("@/lib/wasm");
  return { wasm: createWasmGame({} as never, "", "") };
});
vi.mock("./timeline", () => ({ resetTimelineCursor: () => {} }));
import { wasm } from "./common";
import { eu4Reparse } from "./init";
import type { PlaythroughId } from "@/features/campaign/types";

it("keeps a save that opens while a newer autosave of the campaign is read", async () => {
  const reparse = vi.fn();
  wasm.save = { reparse, free: () => {} } as never;
  const autosave = { kind: "file", name: "autosave.eu4" } as FileSystemFileHandle;
  // The player steps to an upload while the worker reads the autosave.
  const next = { kind: "remote", url: "/api/saves/next/file" } as const;
  const file = {
    arrayBuffer: async () => {
      wasm.stash(new Uint8Array(), next);
      return new ArrayBuffer(0);
    },
  } as unknown as File;
  const result = await eu4Reparse(autosave, file, "c" as PlaythroughId, true);
  expect(result).toEqual({ kind: "replaced" });
  expect(reparse).not.toHaveBeenCalled();
  expect(wasm.held).toBe(next);
});
