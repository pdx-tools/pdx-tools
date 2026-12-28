import { expect, it, vi } from "vitest";
import { discoverBundles, resolveBundle } from "./gameBundles";

const files = (name: string, versions: string[]) =>
  Object.fromEntries(versions.map((v) => [`../assets/game/eu5/${v}/${name}`, `${name}@${v}`]));

const bundles = discoverBundles({
  game: files("game.zip", ["1.20", "1.9", "1.17", "1.18", "common"]),
  map: files("map.zip", ["1.9", "1.17", "1.20"]),
});

it("finds the versions with every part, in the order of the versions", () => {
  expect(bundles.map(({ version }) => version)).toEqual(["1.9", "1.17", "1.20"]);
  expect(bundles[0].urls).toEqual({ game: "game.zip@1.9", map: "map.zip@1.9" });
});

it.each([
  ["1.17.4", "1.17"],
  ["1.18", "1.20"],
])("gives a save of %s the files of %s", (version, expected) => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(resolveBundle(bundles, version)?.version).toBe(expected);
});
