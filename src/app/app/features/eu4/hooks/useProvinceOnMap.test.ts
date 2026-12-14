import { beforeEach, expect, it, vi } from "vitest";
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
import { provinceHighlight } from "./useProvinceOnMap";

/** A map that province details has lit, and the highlights that it was asked for. */
function fakeMap(highlighted: readonly number[] | undefined) {
  const asked: (readonly number[] | undefined)[] = [];
  const map = {
    highlighted,
    highlightProvince: async ({ colorIndices }: { colorIndices: readonly number[] }) => {
      asked.push(colorIndices);
      map.highlighted = colorIndices;
    },
    unhighlightProvince: async () => {
      asked.push(undefined);
      map.highlighted = undefined;
    },
  };
  return { map, asked, highlight: provinceHighlight(map as unknown as MapController) };
}

/** Let the worker and the map answer. */
const settled = () => new Promise((resolve) => setTimeout(resolve));

it("lights the latest row and puts back what was lit before once the rows let go", async () => {
  const { map, asked, highlight } = fakeMap([7]);
  highlight.hover(1);
  await settled();
  highlight.hover(2);
  // The map is busy with 2, so the wishes until it answers are passed over but the last.
  highlight.hover(3);
  highlight.hover(null);
  highlight.focus(4);
  await settled();
  highlight.focus(null);
  await settled();
  expect(asked).toEqual([[101], [102], [104], [7]]);
  expect(map.highlighted).toEqual([7]);
});

it("lights every province of a list and puts back what was lit before", async () => {
  const { map, highlight } = fakeMap([7]);
  highlight.hover([1, 2, 3]);
  await settled();
  expect(map.highlighted).toEqual([101, 102, 103]);
  highlight.hover(null);
  await settled();
  expect(map.highlighted).toEqual([7]);
});

it("keeps a province lit when another list that does not hold it lets go", async () => {
  const { map, highlight } = fakeMap(undefined);
  const other = provinceHighlight(map as unknown as MapController);
  highlight.focus(3);
  other.hover(4);
  await settled();
  // The other list unmounts, as a scrolled row does.
  other.hover(null);
  other.focus(null);
  await settled();
  expect(map.highlighted).toEqual([103]);
});

it("puts back a province picked on the map while the rows held the highlight", async () => {
  const { map, highlight } = fakeMap([7]);
  highlight.focus(3);
  await settled();
  // Province details lights the province picked on the map.
  await map.highlightProvince({ colorIndices: [9] });
  highlight.focus(null);
  await settled();
  expect(map.highlighted).toEqual([9]);
});

it("lights the rows again after the worker failed once", async () => {
  const { map, highlight } = fakeMap(undefined);
  const worker = { eu4GetProvinceIdToColorIndex: vi.fn() };
  worker.eu4GetProvinceIdToColorIndex
    .mockRejectedValueOnce(Error("busy"))
    .mockResolvedValue(Uint16Array.from({ length: 10 }, (_, i) => i + 100));
  getWorker.mockReturnValue(worker);
  highlight.hover(3);
  await settled();
  highlight.hover(4);
  await settled();
  expect(map.highlighted).toEqual([104]);
});
