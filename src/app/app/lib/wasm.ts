import { fetchOk } from "@/lib/fetch";
import { check } from "@/lib/isPresent";
import { timeAsync } from "./timeit";

type Allocated = {
  free(): void;
};

type Wasm<P> = {
  default(path: { module_or_path: P }): Promise<unknown>;
  melt(data: Uint8Array): Blob;
  set_tokens(tokens: Uint8Array): void;
};

type StashOp =
  | {
      kind: "file";
      file: File;
    }
  | {
      kind: "handle";
      file: FileSystemFileHandle;
      lastModified: number;
    }
  | { kind: "remote"; url: string };

/** A folder of saves, and whether a save in it is of the open campaign. */
export type WatchedFolder = {
  handle: FileSystemDirectoryHandle;
  /** Such as ".eu4". */
  extension: string;
  /** Throws for a save that cannot be read yet. */
  accept: (data: Uint8Array) => boolean;
};

export function createWasmGame<WasmModule extends Wasm<P>, SaveFile extends Allocated, P>(
  mod: WasmModule,
  wasmPath: P,
  tokenPath: string,
) {
  let _save: SaveFile | undefined;
  let bytes = new Uint8Array();
  let initTask: Promise<void> | undefined = undefined;
  let initialized = false;
  let stashed: StashOp | undefined;

  const loadModule = async () => {
    const [tokenData] = await Promise.all([
      fetchOk(tokenPath).then((x) => x.arrayBuffer()),
      mod.default({ module_or_path: wasmPath }),
    ]);
    mod.set_tokens(new Uint8Array(tokenData));
    initialized = true;
  };

  const initializeModule = () => (initTask = initTask ?? loadModule());

  return new (class {
    get module() {
      check(initialized, "wasm module not yet initialized");
      return mod;
    }

    initializeModule = initializeModule;

    get save(): SaveFile {
      return check(_save, "save is undefined");
    }

    set save(newSave: SaveFile) {
      _save?.free();
      _save = newSave;
    }

    async viewData() {
      switch (stashed?.kind) {
        case undefined:
          throw new Error("expected raw data to exist");
        case "file":
          return stashed.file.arrayBuffer().then((x) => new Uint8Array(x));
        case "handle":
          return stashed.file
            .getFile()
            .then((x) => x.arrayBuffer())
            .then((x) => new Uint8Array(x));
        case "remote":
          return fetchOk(stashed.url, { cache: "force-cache" })
            .then((x) => x.arrayBuffer())
            .then((x) => new Uint8Array(x));
      }
    }

    async melt(): Promise<Blob> {
      const data = await this.viewData();
      return this.module.melt(data);
    }

    stash(data: Uint8Array<ArrayBuffer>, stashOp: StashOp) {
      bytes = data;
      stashed = stashOp;
    }

    supportsFileObserver() {
      return stashed?.kind === "handle";
    }

    /**
     * Call `callback` with each later write of the open save. With a folder,
     * the write can be any save in it that `folder.accept` takes, such as an
     * autosave of the same campaign. `moved` is then the file of the write,
     * when it is not the open file. The callback tells whether the open save
     * took the write, and so reads its file from now on.
     */
    startFileObserver(
      callback: (
        data: Uint8Array,
        file: File,
        moved: FileSystemFileHandle | null,
      ) => Promise<boolean> | boolean,
      folder?: WatchedFolder,
    ) {
      const open = stashed;
      if (open?.kind !== "handle" && (folder === undefined || open?.kind !== "file")) {
        throw new Error("file observer not supported");
      }

      let current = open.kind === "handle" ? open.file : null;
      let lastModified = open.kind === "handle" ? open.lastModified : open.file.lastModified;
      // The saves of other campaigns, and files that are not saves, so they are read once.
      const rejected = new Map<string, number>();
      let timeoutHandle: ReturnType<typeof setTimeout>;
      let stopped = false;
      // The saves in the folder before the watch are not its writes.
      let seeded = folder === undefined;

      function intervalCheck() {
        // The game may still be writing the save. Try again on the next tick.
        poll()
          .catch((error: unknown) => console.warn("Unable to check the save for changes", error))
          .finally(() => {
            if (!stopped) timeoutHandle = setTimeout(() => intervalCheck(), 5000);
          });
      }

      async function nextWrite() {
        if (folder === undefined) {
          const handle = current!;
          const file = await timeAsync("poll file", () => handle.getFile());
          if (file.lastModified <= lastModified) return null;
          const data = new Uint8Array(
            await timeAsync("read polled file", () => file.arrayBuffer()),
          );
          return { handle, file, data };
        }

        // A rename keeps the time of a write, so a rotated autosave is not a write.
        const handles: FileSystemFileHandle[] = [];
        for await (const handle of folder.handle.values()) {
          if (handle.kind === "file" && handle.name.toLowerCase().endsWith(folder.extension)) {
            handles.push(handle);
          }
        }
        // In parallel, a sweep of 1000 saves takes about a third of the time.
        const files = await Promise.all(handles.map((x) => x.getFile().catch(() => null)));

        const written: { handle: FileSystemFileHandle; file: File }[] = [];
        let newest = lastModified;
        for (const [i, handle] of handles.entries()) {
          const file = files[i];
          if (file === null) continue;
          newest = Math.max(newest, file.lastModified);
          if (file.lastModified <= lastModified) continue;
          if (rejected.get(handle.name) === file.lastModified) continue;
          written.push({ handle, file });
        }
        if (!seeded) {
          seeded = true;
          lastModified = newest;
          return null;
        }

        written.sort((a, b) => b.file.lastModified - a.file.lastModified);
        for (const { handle, file } of written) {
          // A save that is still written cannot be read, so it is read on the next tick.
          const data = await file.arrayBuffer().then(
            (x) => new Uint8Array(x),
            () => null,
          );
          if (data === null) continue;
          let accepted = false;
          try {
            accepted = folder.accept(data);
          } catch {
            // Read whole, so it is not a save. A later write gives it another time.
          }
          if (accepted) return { handle, file, data };
          rejected.set(handle.name, file.lastModified);
        }
        return null;
      }

      async function poll() {
        const write = await nextWrite();
        if (write === null || stopped) return;
        const { handle, file, data } = write;
        lastModified = file.lastModified;
        const isOpen =
          current === handle || (current !== null && (await current.isSameEntry(handle)));
        if (!(await callback(data, file, isOpen ? null : handle))) return;
        if (!isOpen) current = handle;
        stashed = { kind: "handle", file: current!, lastModified };
      }

      intervalCheck();

      return {
        stopObserver() {
          stopped = true;
          clearTimeout(timeoutHandle);
        },
      };
    }

    viewStash() {
      return bytes;
    }

    takeStash() {
      const result = bytes;
      if (result.length === 0) {
        throw new Error("stash is empty");
      }
      bytes = new Uint8Array();
      return result;
    }
  })();
}
