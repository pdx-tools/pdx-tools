import { fetchOk } from "@/lib/fetch";
import { check } from "@/lib/isPresent";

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
    }
  | { kind: "remote"; url: string };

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

    /** The open save is now this file, such as a newer autosave of its campaign. */
    follow(handle: FileSystemFileHandle) {
      stashed = { kind: "handle", file: handle };
    }

    /** True when the open save was read from this file or handle, as another thread sent it. */
    async holds(
      source: { kind: "file"; file: File } | { kind: "handle"; file: FileSystemFileHandle },
    ) {
      const op = stashed;
      let same = false;
      if (op?.kind === "handle" && source.kind === "handle") {
        same = await op.file.isSameEntry(source.file);
      } else if (op?.kind === "file" && source.kind === "file") {
        const [a, b] = [op.file, source.file];
        same = a.name === b.name && a.size === b.size && a.lastModified === b.lastModified;
      }
      // Another save can open while the entries are compared.
      return same && stashed === op;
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
