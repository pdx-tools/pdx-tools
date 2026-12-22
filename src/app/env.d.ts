import type * as CloudflareWorkersModule from "cloudflare:workers";

declare global {
  type CloudflareWorkerEnv = typeof CloudflareWorkersModule.env;
  interface Env extends CloudflareWorkerEnv {}

  // The DOM lib's `CacheStorage` omits Cloudflare's per-zone `default` cache,
  // which the Workers runtime always exposes. Augment it back in.
  interface CacheStorage {
    readonly default: Cache;
  }

  // The DOM lib omits the file access that only workers have.
  interface FileSystemFileHandle {
    createSyncAccessHandle(): Promise<FileSystemSyncAccessHandle>;
    /** Rename a file of the private files. */
    move(name: string): Promise<void>;
  }
  interface FileSystemSyncAccessHandle {
    write(data: Uint8Array<ArrayBuffer>, options?: { at?: number }): number;
    truncate(size: number): void;
    flush(): void;
    close(): void;
  }
}
