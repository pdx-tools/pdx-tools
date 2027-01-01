import { discoverBundles, resolveBundle } from "@/lib/gameBundles";

const bundles = discoverBundles({
  game: import.meta.glob<true, string, string>("../../../../../assets/game/hoi4/*/game.zip", {
    query: "?url",
    eager: true,
    import: "default",
  }),
  map: import.meta.glob<true, string, string>("../../../../../assets/game/hoi4/*/map.zip", {
    query: "?url",
    eager: true,
    import: "default",
  }),
});

/** The game files for a save, or null when the page has none. Most versions keep the map as it was. */
export const hoi4Bundle = (version: string) => resolveBundle(bundles, version, "nearest");
