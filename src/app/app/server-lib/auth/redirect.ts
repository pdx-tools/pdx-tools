/**
 * Resolves the path `to` against `origin`, or returns the origin's home page when
 * `to` is missing, isn't a path, or leads to another origin.
 *
 * Both checks are needed. The URL parser drops tabs and newlines, so a path can
 * hide a `//host`, and a `blob:` URL reports the origin it embeds while leaving
 * HTML in the rest of it unescaped.
 */
export function safeRedirect(to: string | null | undefined, origin: string): URL {
  const home = new URL("/", origin);
  const dest = to?.startsWith("/") ? URL.parse(to, home) : null;
  return dest?.origin === home.origin ? dest : home;
}
