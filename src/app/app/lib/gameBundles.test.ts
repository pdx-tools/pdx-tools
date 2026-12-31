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
  ["1.17.4", "nearest", "1.17"],
  ["1.18.0", "nearest", "1.17"],
  ["1.19.3", "nearest", "1.20"],
  ["1.13", "nearest", "1.9"],
  ["2.0", "nearest", "1.20"],
  ["1.18", "latest", "1.20"],
] as const)("gives a save of %s by the %s rule the files of %s", (version, rule, expected) => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(resolveBundle(bundles, version, rule)?.version).toBe(expected);
});
