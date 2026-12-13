import { expect, it, vi } from "vitest";
import type { MapController } from "@pdx.tools/map";

vi.mock("../store", () => ({}));
// The color index of a province is its ID plus 100.
vi.mock("../worker", () => ({
  getEu4Worker: () => ({
    eu4GetProvinceIdToColorIndex: async () => Uint16Array.from({ length: 10 }, (_, i) => i + 100),
  }),
}));
import { provinceHighlight } from "./useProvinceOnMap";

/** A map that province details has lit, and the highlights that it was asked for. */
function fakeMap(highlighted: number | undefined) {
  const asked: (number | undefined)[] = [];
  const map = {
    highlighted,
    highlightProvince: async ({ colorIndex }: { colorIndex: number }) => {
      asked.push(colorIndex);
      map.highlighted = colorIndex;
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
  const { map, asked, highlight } = fakeMap(7);
  highlight.focus(null);
  await settled();
  highlight.hover(1);
  // The map is busy with 1, so the wishes until it answers are passed over but the last.
  highlight.hover(2);
  highlight.hover(3);
  highlight.hover(null);
  highlight.focus(4);
  await settled();
  highlight.focus(null);
  await settled();
  expect(asked).toEqual([101, 104, 7]);
  expect(map.highlighted).toBe(7);
});

it("keeps the picked province lit once the rows let go", async () => {
  const { map, highlight } = fakeMap(undefined);
  highlight.hover(3);
  highlight.pick(3);
  highlight.hover(null);
  await settled();
  expect(map.highlighted).toBe(103);
});
