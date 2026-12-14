import { use, useEffect, useMemo } from "react";

type PromiseCache = {
  <T>(key: string, load: () => Promise<T>): Promise<T>;
  /** Let the key go, unless it holds another promise by now. */
  forget: (key: string, promise: Promise<unknown>) => void;
};

/**
 * Promises by key, so that every reader of a key gets the one promise, as
 * React's `use` needs. The keys read last stay, up to `limit`.
 */
export function promiseCache(limit = 16): PromiseCache {
  const promises = new Map<string, Promise<unknown>>();
  const cache = <T>(key: string, load: () => Promise<T>) => {
    const promise = (promises.get(key) as Promise<T> | undefined) ?? load();
    promises.delete(key);
    promises.set(key, promise);
    if (promises.size > limit) promises.delete(promises.keys().next().value!);
    return promise;
  };
  const forget = (key: string, promise: Promise<unknown>) => {
    if (promises.get(key) === promise) promises.delete(key);
  };
  return Object.assign(cache, { forget });
}

/** The cache of each scope, such as a save, which goes with it. */
export function scopedPromiseCache(limit?: number) {
  const caches = new WeakMap<object, PromiseCache>();
  return (scope: object) => {
    let cache = caches.get(scope);
    if (!cache) caches.set(scope, (cache = promiseCache(limit)));
    return cache;
  };
}

/**
 * Read the answer of a key, as `use` does, or null without a key. The
 * component keeps the promise that it read, so a failure that it shows is
 * not asked again on its next renders. Once shown, the failure leaves the
 * cache, so the next component to mount asks again.
 */
export function useCachedAnswer<T extends { error: string | null }>(
  cache: PromiseCache,
  key: string | null,
  load: () => Promise<T>,
): T | null {
  // The key names what `load` asks, so a new `load` of the same key asks nothing new.
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  const promise = useMemo(() => key && cache(key, load), [cache, key]);
  const answer = promise ? use(promise) : null;
  useEffect(() => {
    if (key && promise && answer?.error) cache.forget(key, promise);
  }, [cache, key, promise, answer]);
  return answer;
}
