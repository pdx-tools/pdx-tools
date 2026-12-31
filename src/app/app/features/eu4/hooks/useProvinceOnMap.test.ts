import { afterEach, expect, it, vi } from "vitest";
import type { Eu4Map } from "../map/eu4Map";

vi.mock("../store", () => ({}));
vi.mock("@/lib/captureException", () => ({ captureException: () => {} }));
afterEach(() => vi.unstubAllGlobals());
import { provinceHighlight, selectProvince } from "./useProvinceOnMap";

/** A map that records the highlights it is sent; the last one is what it shows. */
function fakeMap() {
  const sent: (readonly number[])[] = [];
  const map = {
    lightProvinces: async (provinces: readonly number[]) => {
      sent.push(provinces);
    },
  } as unknown as Eu4Map;
  const lit = () => sent.at(-1) ?? [];
  return { map, sent, lit, list: () => provinceHighlight(map) };
}

it("lights the table's row after the chart lets go late", () => {
  const { lit, list } = fakeMap();
  const [chart, table] = [list(), list()];
  // Two battles on one date: the chart lights its column
  chart.hover([1, 2]);
  table.hover(1);
  // The chart's tip hides after the pointer reached the table
  chart.hover(null);
  table.hover(2);
  expect(lit()).toEqual([2]);
});

it("lights a focused province only for keyboard focus", () => {
  const { map, lit, list } = fakeMap();
  const rows = list();
  selectProvince(map, 7);
  let keyboard = true;
  vi.stubGlobal("document", { activeElement: { matches: () => keyboard } });
  rows.focus(3);
  expect(lit()).toEqual([3]);
  // Then a click hovers and focuses another row, and the pointer leaves
  keyboard = false;
  rows.hover(5);
  rows.focus(5);
  rows.hover(null);
  expect(lit()).toEqual([7]);
  rows.hover(5);
  expect(lit()).toEqual([5]);
});

it("puts back the province picked on the map once the rows let go", () => {
  const { map, lit, list } = fakeMap();
  const rows = list();
  rows.hover(5);
  selectProvince(map, 9);
  expect(lit()).toEqual([5]);
  rows.hover(null);
  expect(lit()).toEqual([9]);

  rows.hover(5);
  selectProvince(map, 5);
  rows.hover(null);
  expect(lit()).toEqual([5]);
});

it("keeps a list's pick lit after the pointer leaves, until it is dropped", () => {
  const { map, lit, list } = fakeMap();
  const rows = list();
  selectProvince(map, 7);
  rows.pick([1, 2]);
  rows.hover(5);
  expect(lit()).toEqual([5]);
  rows.hover(null);
  expect(lit()).toEqual([1, 2]);
  list().pick(null);
  expect(lit()).toEqual([1, 2]);
  rows.pick(null);
  expect(lit()).toEqual([7]);
});

it("lets go of only what an unmounting list holds", () => {
  const { map, lit, list } = fakeMap();
  const [a, b] = [list(), list()];
  selectProvince(map, 7);
  a.focus(3);
  b.hover(4);
  expect(lit()).toEqual([4]);
  b.hover(null);
  b.focus(null);
  expect(lit()).toEqual([3]);
  a.hover(null);
  a.focus(null);
  expect(lit()).toEqual([7]);
});

it("sends only changes, and the last change wins", () => {
  const { map, sent, lit, list } = fakeMap();
  const rows = list();
  selectProvince(map, 7);
  rows.hover(1);
  rows.hover(2);
  rows.hover(null);
  expect(lit()).toEqual([7]);
  const calls = sent.length;
  rows.hover(4);
  rows.hover(4);
  expect(sent.length).toBe(calls + 1);
});
