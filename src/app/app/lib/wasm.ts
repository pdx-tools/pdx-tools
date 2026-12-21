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
  /** `copy` has the same content, and the game does not write over it. */
  { kind: "file"; file: File; copy?: File } | { kind: "remote"; url: string };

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

  /** Load the module once. A failed load is tried again on the next call. */
  const initializeModule = () =>
    (initTask ??= loadModule().catch((error: unknown) => {
      initTask = undefined;
      throw error;
    }));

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
          return (stashed.copy ?? stashed.file).arrayBuffer().then((x) => new Uint8Array(x));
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

    /** The open save, whose bytes are not kept in memory, is now one that was read from this file. */
    follow(file: File, copy?: File) {
      stashed = { kind: "file", file, copy };
    }

    /** True when the open save was read from this file, as another thread sent it. */
    holds(file: File) {
      return (
        stashed?.kind === "file" &&
        stashed.file.size === file.size &&
        stashed.file.lastModified === file.lastModified
      );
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
