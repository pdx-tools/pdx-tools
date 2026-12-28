import { discoverBundles, resolveBundle } from "@/lib/gameBundles";

const bundles = discoverBundles({
  game: import.meta.glob<true, string, string>("../../../../../assets/game/vic3/*/game.zip", {
    query: "?url",
    eager: true,
    import: "default",
  }),
  map: import.meta.glob<true, string, string>("../../../../../assets/game/vic3/*/map.zip", {
    query: "?url",
    eager: true,
    import: "default",
  }),
});

/**
 * The game files of the version of a save, or of the nearest version. Null in a checkout without
 * any game files.
 */
export const vic3Bundle = (version: string) => resolveBundle(bundles, version, "nearest");
