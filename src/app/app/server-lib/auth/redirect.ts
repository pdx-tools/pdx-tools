/**
 * Resolves `to` against `origin`, or returns the origin's home page when `to` is
 * missing or leads to another origin. The check is on the parsed URL, as the
 * parser drops tabs and newlines that would hide a `//host` from a prefix check.
 */
export function safeRedirect(to: string | null | undefined, origin: string): URL {
  const home = new URL("/", origin);
  const dest = to ? URL.parse(to, home) : null;
  return dest?.origin === home.origin ? dest : home;
}
