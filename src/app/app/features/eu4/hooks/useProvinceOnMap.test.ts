import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { MapController } from "@pdx.tools/map";

vi.mock("../store", () => ({}));
vi.mock("@/lib/captureException", () => ({ captureException: () => {} }));
// The color index of a province is its ID plus 100.
const getWorker = vi.hoisted(() => vi.fn());
vi.mock("../worker", () => ({ getEu4Worker: getWorker }));
beforeEach(() =>
  getWorker.mockReturnValue({
    eu4GetProvinceIdToColorIndex: async () => Uint16Array.from({ length: 10 }, (_, i) => i + 100),
  }),
);
afterEach(() => vi.unstubAllGlobals());
import { provinceHighlight, selectProvince } from "./useProvinceOnMap";

/** A map that records the highlights it is sent; the last one is what it shows. */
function fakeMap() {
  const sent: (readonly number[])[] = [];
  const map = {
    highlightProvince: async ({ colorIndices }: { colorIndices: readonly number[] }) => {
      sent.push(colorIndices);
    },
    unhighlightProvince: async () => {
      sent.push([]);
    },
  } as unknown as MapController;
  const lit = () => sent.at(-1) ?? [];
  return { map, sent, lit, list: () => provinceHighlight(map) };
}

/** Let the worker answer. */
const settled = () => new Promise((resolve) => setTimeout(resolve));

it("lights the table's row after the chart lets go late", async () => {
  const { lit, list } = fakeMap();
  const [chart, table] = [list(), list()];
  // Two battles on one date: the chart lights its column
  chart.hover([1, 2]);
  await settled();
  table.hover(1);
  // The chart's tip hides after the pointer reached the table
  chart.hover(null);
  table.hover(2);
  expect(lit()).toEqual([102]);
});

it("lights a focused province only for keyboard focus", async () => {
  const { map, lit, list } = fakeMap();
  const rows = list();
  selectProvince(map, 107);
  let keyboard = true;
  vi.stubGlobal("document", { activeElement: { matches: () => keyboard } });
  rows.focus(3);
  await settled();
  expect(lit()).toEqual([103]);
  // Then a click hovers and focuses another row, and the pointer leaves
  keyboard = false;
  rows.hover(5);
  rows.focus(5);
  rows.hover(null);
  expect(lit()).toEqual([107]);
  rows.hover(5);
  expect(lit()).toEqual([105]);
});

it("puts back the province picked on the map once the rows let go", async () => {
  const { map, lit, list } = fakeMap();
  const rows = list();
  rows.hover(5);
  await settled();
  selectProvince(map, 109);
  expect(lit()).toEqual([105]);
  rows.hover(null);
  expect(lit()).toEqual([109]);

  rows.hover(5);
  selectProvince(map, 105);
  rows.hover(null);
  expect(lit()).toEqual([105]);
});

it("keeps a list's pick lit after the pointer leaves, until it is dropped", async () => {
  const { map, lit, list } = fakeMap();
  const rows = list();
  selectProvince(map, 107);
  rows.pick([1, 2]);
  await settled();
  rows.hover(5);
  expect(lit()).toEqual([105]);
  rows.hover(null);
  expect(lit()).toEqual([101, 102]);
  list().pick(null);
  expect(lit()).toEqual([101, 102]);
  rows.pick(null);
  expect(lit()).toEqual([107]);
});

it("lights the province picked on the map without waiting on the worker", () => {
  getWorker.mockReturnValue({ eu4GetProvinceIdToColorIndex: () => new Promise(() => {}) });
  const { map, lit } = fakeMap();
  selectProvince(map, 107);
  expect(lit()).toEqual([107]);
});

it("lets go of only what an unmounting list holds", async () => {
  const { map, lit, list } = fakeMap();
  const [a, b] = [list(), list()];
  selectProvince(map, 107);
  a.focus(3);
  b.hover(4);
  await settled();
  expect(lit()).toEqual([104]);
  b.hover(null);
  b.focus(null);
  expect(lit()).toEqual([103]);
  a.hover(null);
  a.focus(null);
  expect(lit()).toEqual([107]);
});

it("sends only changes, and the last change wins", async () => {
  const { map, sent, lit, list } = fakeMap();
  const rows = list();
  selectProvince(map, 107);
  rows.hover(1);
  await settled();
  rows.hover(2);
  rows.hover(null);
  expect(lit()).toEqual([107]);
  const calls = sent.length;
  rows.hover(4);
  rows.hover(4);
  expect(sent.length).toBe(calls + 1);
});

it("lights nothing once the worker answers if the rows let go before", async () => {
  const { sent, list } = fakeMap();
  const rows = list();
  rows.hover(1);
  rows.hover(null);
  await settled();
  expect(sent).toEqual([]);
});
