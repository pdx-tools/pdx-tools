import { expect, it } from "vitest";
import { keptNarrowed } from "./set";
import type { PanelSet } from "./set";

it("keeps the countries of a drag in another map mode, without the box", () => {
  const rows = new Set([3, 5]);
  const before: PanelSet = {
    kind: "country",
    lit: null,
    narrowed: { rows, text: "of 9 countries", area: { x: [0, 1], y: [0, 1] } },
  };
  expect(keptNarrowed("country", before)).toEqual({ rows, text: "of 9 countries" });
  expect(keptNarrowed("market", before)).toBeNull();
  expect(keptNarrowed("location", { ...before, kind: "location" })).toBeNull();
});
