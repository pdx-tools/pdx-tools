import { expect, it } from "vitest";
import { SELECTION_PERIOD_MS, nextSelection } from "./selection";
import type { AnalysisSelection } from "./selection";

const selection = (ids: string[], generation = 1): AnalysisSelection => ({
  campaignId: "campaign",
  generation,
  ids,
});

it("waits with more snapshots for the rest of the period, then shows the latest", () => {
  const a = selection(["a"]);
  const abc = selection(["a", "b", "c"]);
  expect(nextSelection(a, abc, 100)).toEqual({ wait: SELECTION_PERIOD_MS - 100 });
  expect(nextSelection(a, abc, SELECTION_PERIOD_MS)).toEqual({ wait: 0 });
  expect(nextSelection(a, abc, 3 * SELECTION_PERIOD_MS)).toEqual({ wait: 0 });
});

it("keeps an equal selection, so its figures keep their answers", () => {
  const shown = selection(["a"]);
  const next = nextSelection(shown, selection(["a"]));
  expect("show" in next && next.show).toBe(shown);
});

it("shows another session or a clear at once, never with the old snapshots", () => {
  const shown = selection(["a", "b"]);
  const cleared = selection(["a"], 2);
  expect(nextSelection(shown, cleared)).toEqual({ show: cleared });
  expect(nextSelection(shown, null)).toEqual({ show: null });
  const other = { ...selection(["c"]), campaignId: "other" };
  expect(nextSelection(shown, other)).toEqual({ show: other });
});
