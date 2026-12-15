import type * as CloudflareWorkersModule from "cloudflare:workers";
import type { PreviewSaves } from "./app/server-lib/preview-saves";

declare global {
  // A binding to a Worker by name has no RPC types.
  type CloudflareWorkerEnv = typeof CloudflareWorkersModule.env & {
    PREVIEW_SAVES?: Service<PreviewSaves>;
  };
  interface Env extends CloudflareWorkerEnv {}

  // The DOM lib's `CacheStorage` omits Cloudflare's per-zone `default` cache,
  // which the Workers runtime always exposes. Augment it back in.
  interface CacheStorage {
    readonly default: Cache;
  }
}
