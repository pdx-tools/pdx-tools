/** The compiled files of a game by path, as `import.meta.glob` gives them */
type BundleGlob = Record<string, string>;

interface Bundle<Part extends string> {
  /** "major.minor" */
  version: string;
  urls: Record<Part, string>;
}

/** The bundles of a game, from the oldest to the newest: the versions that have a file for each part. */
export function discoverBundles<Part extends string>(
  parts: Record<Part, BundleGlob>,
): Bundle<Part>[] {
  const found = new Map<string, Partial<Record<Part, string>>>();
  for (const part of Object.keys(parts) as Part[])
    for (const [path, url] of Object.entries(parts[part])) {
      const version = /\/(\d+\.\d+)\/[^/]+$/.exec(path)?.[1];
      if (version) found.set(version, { ...found.get(version), [part]: url });
    }
  const count = Object.keys(parts).length;
  return [...found]
    .filter(([, urls]) => Object.keys(urls).length === count)
    .map(([version, urls]) => ({ version, urls: urls as Record<Part, string> }))
    .sort((a, b) => ordinal(a.version) - ordinal(b.version));
}

/**
 * A version as a number, to sort versions and to measure how far apart they are. Two major
 * versions are further apart than any two minor versions of one.
 */
function ordinal(version: string) {
  const [major, minor] = version.split(".").map(Number);
  return major * 1000 + minor;
}

/**
 * What a save takes whose own version has no bundle:
 * - `nearest`: the closest version, and the older of two that are as close. The newest for
 *   a save whose version is unknown.
 * - `latest`: the newest.
 */
type BundleRule = "nearest" | "latest";

/**
 * The bundle for a save of `version`, such as "1.19.3": that of its own minor version, else the
 * one that `rule` picks. Null only when there are no bundles.
 */
export function resolveBundle<Part extends string>(
  bundles: readonly Bundle<Part>[],
  version: string,
  rule: BundleRule,
): Bundle<Part> | null {
  const wanted = ordinal(version);
  const away = (bundle: Bundle<Part>) => Math.abs(ordinal(bundle.version) - wanted);
  const exact = bundles.find((bundle) => away(bundle) === 0);
  if (exact || bundles.length === 0) return exact ?? null;
  const other =
    rule === "latest" || Number.isNaN(wanted)
      ? bundles[bundles.length - 1]
      : bundles.reduce((near, bundle) => (away(bundle) < away(near) ? bundle : near));
  console.warn(`No game files of version ${version}, so those of ${other.version} are used`);
  return other;
}

/** Whose map the page has, where it is not that of the save. `version` is that of the map. */
export function mapNote(
  { hasMap, isOwnMap, mods }: { hasMap: boolean; isOwnMap: boolean; mods: readonly string[] },
  version: string | null,
): string | null {
  if (!hasMap || isOwnMap) return null;
  return mods.length > 0 ? "Base game map" : `Map of ${version}`;
}
