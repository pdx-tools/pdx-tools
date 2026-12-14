type Load = <T>(key: string, load: () => Promise<T>) => Promise<T>;

/**
 * Promises for `use`, by key, so that each render of a read gets the same
 * promise. Only the last `limit` keys read stay: a read on screen is read
 * again on each render, so it stays, and what nothing reads goes.
 */
export function promiseCache(limit = 16): Load {
  const promises = new Map<string, Promise<unknown>>();
  return <T>(key: string, load: () => Promise<T>) => {
    const promise = (promises.get(key) as Promise<T> | undefined) ?? load();
    // The newest last, so the oldest goes first.
    promises.delete(key);
    promises.set(key, promise);
    if (promises.size > limit) promises.delete(promises.keys().next().value!);
    return promise;
  };
}

/** A promise cache of each scope, such as an open save, which goes with its scope. */
export function scopedPromiseCache(limit?: number) {
  const caches = new WeakMap<object, Load>();
  return <T>(scope: object, key: string, load: () => Promise<T>) => {
    let cache = caches.get(scope);
    if (!cache) caches.set(scope, (cache = promiseCache(limit)));
    return cache(key, load);
  };
}
