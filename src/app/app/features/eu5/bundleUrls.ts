import { check } from "@/lib/isPresent";
import { discoverBundles, resolveBundle } from "@/lib/gameBundles";

const bundles = discoverBundles({
  game: import.meta.glob<true, string, string>("../../../../../assets/game/eu5/*/game.zip", {
    query: "?url",
    eager: true,
    import: "default",
  }),
  map: import.meta.glob<true, string, string>("../../../../../assets/game/eu5/*/map.zip", {
    query: "?url",
    eager: true,
    import: "default",
  }),
  loc: import.meta.glob<true, string, string>("../../../../../assets/game/eu5/*/loc-en.zip", {
    query: "?url",
    eager: true,
    import: "default",
  }),
});

export const eu5Bundle = (version: string) =>
  check(resolveBundle(bundles, version, "latest"), "No complete EU5 optimized bundles found");
export type BundleUrls = ReturnType<typeof eu5Bundle>["urls"];
