/**
 * Resolves `to` against `origin`, or returns the origin's home page when `to` is
 * missing or leads elsewhere.
 *
 * The check is on the serialized URL, since that is what a browser is sent. The
 * raw input can hide a `//host` behind a tab or newline, and `URL.origin` leaves
 * out a username and sees through `blob:`.
 */
export function safeRedirect(to: string | null | undefined, origin: string): URL {
  const home = new URL("/", origin);
  const dest = to ? URL.parse(to, home) : null;
  return dest?.href.startsWith(home.href) ? dest : home;
}
