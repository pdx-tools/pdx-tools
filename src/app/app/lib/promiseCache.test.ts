import { expect, it, vi } from "vitest";
import { promiseCache, scopedPromiseCache } from "./promiseCache";

it("keeps the keys read last and lets the oldest go", () => {
  const cache = promiseCache(2);
  const load = vi.fn(async () => {});
  const a = cache("a", load);
  cache("b", load);
  // A read keeps its promise among the newest, so b goes for c.
  expect(cache("a", load)).toBe(a);
  cache("c", load);
  expect(cache("a", load)).toBe(a);
  expect(load).toHaveBeenCalledTimes(3);
  cache("b", load);
  expect(load).toHaveBeenCalledTimes(4);
});

it("forgets a key only while it holds the promise forgotten", () => {
  const cache = promiseCache();
  const old = cache("key", async () => {});
  cache.forget("key", old);
  const newer = cache("key", async () => {});
  cache.forget("key", old);
  expect(cache("key", async () => {})).toBe(newer);
});

it("keeps the promises of each scope apart", () => {
  const cache = scopedPromiseCache();
  const load = vi.fn(async () => {});
  const [one, two] = [{}, {}];
  const first = cache(one)("key", load);
  expect(cache(two)("key", load)).not.toBe(first);
  expect(cache(one)("key", load)).toBe(first);
});
