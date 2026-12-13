import { afterEach, expect, it, vi } from "vitest";
import { createWasmGame } from "./wasm";

afterEach(() => vi.useRealTimers());

it("reports the watched file snapshot that supplied the bytes even if the disk file changes during the read", async () => {
  vi.useFakeTimers();
  const game = createWasmGame(
    {
      default: async () => {},
      melt: () => new Blob(),
      set_tokens: () => {},
    },
    "test.wasm",
    "tokens.bin",
  );
  const snapshot = new File(["watched save"], "autosave.eu4", { lastModified: 2 });
  const bytes = new TextEncoder().encode("watched save");
  const reading = Promise.withResolvers<ArrayBuffer>();
  const read = vi.spyOn(snapshot, "arrayBuffer").mockImplementation(() => reading.promise);
  let diskFile = snapshot;
  const handle = { getFile: async () => diskFile } as unknown as FileSystemFileHandle;
  game.stash(new Uint8Array(), { kind: "handle", file: handle, lastModified: 1 });
  const notification = Promise.withResolvers<{ bytes: Uint8Array; file: File }>();
  const observer = game.startFileObserver((bytes, file) => {
    notification.resolve({ bytes, file });
    return true;
  });
  try {
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    diskFile = new File(["newer save"], "autosave.eu4", { lastModified: 3 });
    reading.resolve(bytes.buffer);
    const result = await notification.promise;
    expect(new TextDecoder().decode(result.bytes)).toBe("watched save");
    expect(result.file.lastModified).toBe(2);
    expect(result.file.size).toBe(bytes.byteLength);
  } finally {
    observer.stopObserver();
  }
});

function folderGame() {
  const game = createWasmGame(
    { default: async () => {}, melt: () => new Blob(), set_tokens: () => {} },
    "test.wasm",
    "tokens.bin",
  );
  const files = new Map<string, File>();
  const handle = (name: string) =>
    ({
      kind: "file",
      name,
      getFile: async () => files.get(name)!,
      isSameEntry: async (other: FileSystemFileHandle) => other.name === name,
    }) as unknown as FileSystemFileHandle;
  const folder = {
    values: async function* () {
      for (const name of files.keys()) yield handle(name);
    },
  } as unknown as FileSystemDirectoryHandle;
  const write = (name: string, text: string, lastModified: number) =>
    files.set(name, new File([text], name, { lastModified }));
  return { game, folder, handle, write };
}

it("follows the last save of the campaign that is written to the folder", async () => {
  vi.useFakeTimers();
  const { game, folder, handle, write } = folderGame();
  write("mp.eu4", "campaign 1", 10);
  write("older_autosave.eu4", "campaign 0", 5);
  // A save from before the watch is not followed.
  write("autosave.eu4", "campaign 1", 12);
  game.stash(new Uint8Array(), { kind: "handle", file: handle("mp.eu4"), lastModified: 10 });
  const followed: [string, string | null][] = [];
  const read: string[] = [];
  const observer = game.startFileObserver(
    (data, _file, moved) =>
      followed.push([new TextDecoder().decode(data), moved?.name ?? null]) > 0,
    {
      handle: folder,
      extension: ".eu4",
      accept: (data) => {
        const text = new TextDecoder().decode(data);
        read.push(text);
        return text.startsWith("campaign");
      },
    },
  );
  await vi.advanceTimersByTimeAsync(0);
  try {
    // A rotation keeps the old time, and a save of another game is read once.
    write("mp.eu4", "campaign 2", 15);
    write("older_autosave.eu4", "campaign 1", 10);
    write("autosave.eu4", "campaign 3", 20);
    write("other.eu4", "other", 30);
    await vi.advanceTimersByTimeAsync(5000);
    expect(followed).toEqual([["campaign 3", "autosave.eu4"]]);

    await vi.advanceTimersByTimeAsync(5000);
    write("autosave.eu4", "campaign 4", 40);
    await vi.advanceTimersByTimeAsync(5000);
    expect(followed).toEqual([
      ["campaign 3", "autosave.eu4"],
      ["campaign 4", null],
    ]);
    expect(read.filter((x) => x === "other")).toHaveLength(1);
  } finally {
    observer.stopObserver();
  }
});

it("reads a save of the folder again when the game writes the rest of it", async () => {
  vi.useFakeTimers();
  const { game, folder, write } = folderGame();
  game.stash(new Uint8Array(), {
    kind: "file",
    file: new File(["campaign 1"], "mp.eu4", { lastModified: 10 }),
  });
  const followed: string[] = [];
  let reads = 0;
  const observer = game.startFileObserver(
    (data) => followed.push(new TextDecoder().decode(data)) > 0,
    {
      handle: folder,
      extension: ".eu4",
      accept: (data) => {
        reads += 1;
        if (new TextDecoder().decode(data) === "camp") throw new Error("unexpected end of save");
        return true;
      },
    },
  );
  await vi.advanceTimersByTimeAsync(0);
  try {
    write("autosave.eu4", "camp", 20);
    await vi.advanceTimersByTimeAsync(10000);
    expect([followed, reads]).toEqual([[], 1]);
    write("autosave.eu4", "campaign 2", 21);
    await vi.advanceTimersByTimeAsync(5000);
    expect(followed).toEqual(["campaign 2"]);
  } finally {
    observer.stopObserver();
  }
});

it("keeps the open file when the save does not take a write of the folder", async () => {
  vi.useFakeTimers();
  const { game, folder, handle, write } = folderGame();
  write("mp.eu4", "campaign 1", 10);
  game.stash(new Uint8Array(), { kind: "handle", file: handle("mp.eu4"), lastModified: 10 });
  const moved: (string | null)[] = [];
  const observer = game.startFileObserver(
    (_data, _file, file) => {
      moved.push(file?.name ?? null);
      return moved.length > 1;
    },
    { handle: folder, extension: ".eu4", accept: () => true },
  );
  await vi.advanceTimersByTimeAsync(0);
  try {
    write("autosave.eu4", "campaign 2", 20);
    await vi.advanceTimersByTimeAsync(5000);
    expect(new TextDecoder().decode(await game.viewData())).toBe("campaign 1");

    write("autosave.eu4", "campaign 3", 30);
    await vi.advanceTimersByTimeAsync(5000);
    expect(moved).toEqual(["autosave.eu4", "autosave.eu4"]);
    expect(new TextDecoder().decode(await game.viewData())).toBe("campaign 3");
  } finally {
    observer.stopObserver();
  }
});
