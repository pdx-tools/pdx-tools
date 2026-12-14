// Set once a `vite:preloadError` is seen: a deploy has replaced the asset
// manifest, so chunks referenced by the currently-loaded page may 404. Read by
// `captureException` to suppress the resulting (secondary) errors that every
// React error boundary would otherwise report to Sentry once the app is known
// to be running against a stale deploy. See `lib/preloadError.ts`.
// `checkStaleVersion` also sets it when the server serves another build.
let stale = false;
let pending: Promise<boolean> | undefined;

export function markStaleVersion() {
  stale = true;
}

export function isStaleVersion() {
  return stale;
}

/**
 * Ask the server which build it serves. A different build means a deploy
 * removed the assets of this one. Resolves whether the tab is stale. A server
 * that is unreachable, slow, or answers with a page or no build counts as
 * current.
 */
export function checkStaleVersion(): Promise<boolean> {
  const build: string | undefined = import.meta.env.VITE_BUILD_ID;
  if (stale || !build) {
    return Promise.resolve(stale);
  }

  return (pending ??= fetch("/api/version", {
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  })
    .then((resp) =>
      resp.ok && resp.headers.get("Content-Type")?.startsWith("text/plain") ? resp.text() : build,
    )
    .catch(() => build)
    .then((current) => {
      pending = undefined;
      stale ||= current !== "" && current !== build;
      return stale;
    }));
}
