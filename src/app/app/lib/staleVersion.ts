// Whether a deploy has replaced this build, so assets that the page has yet to
// load may be gone. Set only once the server says that it serves another build.
let stale = false;
let pending: Promise<boolean> | undefined;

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
