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

/** A version as a number, in the order of the versions */
function ordinal(version: string) {
  const [major, minor] = version.split(".").map(Number);
  return major * 1000 + minor;
}

/** The bundle for a save of `version`, such as "1.19.3": its own, or the newest. Null without any */
export function resolveBundle<Part extends string>(
  bundles: readonly Bundle<Part>[],
  version: string,
): Bundle<Part> | null {
  const own = bundles.find((bundle) => ordinal(bundle.version) === ordinal(version));
  const latest = bundles.at(-1);
  if (own || !latest) return own ?? null;
  console.warn(`No game files of version ${version}, so those of ${latest.version} are used`);
  return latest;
}
