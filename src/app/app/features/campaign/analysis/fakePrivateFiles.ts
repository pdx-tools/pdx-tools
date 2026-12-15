/**
 * A browser's private files, in memory, for tests. The browser refuses a
 * write of the files that `refuse` names, as when its quota is used up.
 */
export class Dir {
  dirs = new Map<string, Dir>();
  files = new Map<string, Uint8Array>();
  constructor(private readonly refuse: (name: string) => boolean = () => false) {}
  async getDirectoryHandle(name: string, options?: { create?: boolean }) {
    if (!this.dirs.has(name)) {
      if (!options?.create) throw new DOMException("missing", "NotFoundError");
      this.dirs.set(name, new Dir(this.refuse));
    }
    return this.dirs.get(name)!;
  }
  async getFileHandle(name: string, options?: { create?: boolean }) {
    if (!this.files.has(name)) {
      if (!options?.create) throw new DOMException("missing", "NotFoundError");
      this.files.set(name, new Uint8Array());
    }
    const { files, refuse } = this;
    return {
      getFile: async () => new File([files.get(name)!.slice()], name),
      createSyncAccessHandle: async () => ({
        truncate: () => files.set(name, new Uint8Array()),
        write: (bytes: Uint8Array) => {
          if (refuse(name)) throw new DOMException("full", "QuotaExceededError");
          return files.set(name, bytes.slice()).size;
        },
        flush: () => {},
        close: () => {},
      }),
    };
  }
  async *keys() {
    yield* this.files.keys();
    yield* this.dirs.keys();
  }
  async removeEntry(name: string) {
    if (!this.files.delete(name) && !this.dirs.delete(name))
      throw new DOMException("missing", "NotFoundError");
  }
}

/** Web Locks that grant one request at a time, in order, as for one lock name. */
export function fakeLocks() {
  let held: Promise<unknown> = Promise.resolve();
  return {
    request: <T>(_name: string, run: () => Promise<T>) => {
      const next = held.then(run);
      held = next.catch(() => {});
      return next;
    },
  };
}
