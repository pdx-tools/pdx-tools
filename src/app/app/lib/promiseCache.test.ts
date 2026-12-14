import { expect, it, vi } from "vitest";
import { scopedPromiseCache } from "./promiseCache";

it("keeps the keys read last and lets the oldest go", () => {
  const cache = scopedPromiseCache(2);
  const scope = {};
  const read = (key: string) => cache.read(scope, key, load);
  const load = vi.fn(async () => {});
  const a = read("a");
  read("b");
  // A read keeps its promise among the newest, so b goes for c.
  expect(read("a")).toBe(a);
  read("c");
  expect(read("a")).toBe(a);
  expect(load).toHaveBeenCalledTimes(3);
  read("b");
  expect(load).toHaveBeenCalledTimes(4);
});

it("keeps the promises of each scope apart", () => {
  const cache = scopedPromiseCache();
  const load = vi.fn(async () => {});
  const [one, two] = [{}, {}];
  const first = cache.read(one, "key", load);
  expect(cache.read(two, "key", load)).not.toBe(first);
  expect(cache.read(one, "key", load)).toBe(first);
});
