import { expect, it } from "vitest";
import { SELECTION_PERIOD_MS, nextSelection } from "./selection";
import type { AnalysisSelection } from "./selection";

const selection = (ids: string[], generation = 1): AnalysisSelection => ({
  campaignId: "campaign",
  generation,
  ids,
});

/**
 * Feed the wanted selections at their times, as the hook does: a throttled
 * one shows at the end of the period of the shown one. List each one shown.
 */
function run(steps: [at: number, wanted: AnalysisSelection | null][], end: number) {
  let shown: AnalysisSelection | null = null;
  let shownAt = 0;
  const changes: [number, AnalysisSelection | null][] = [];
  let wanted: AnalysisSelection | null = null;
  const settle = (now: number) => {
    const next = nextSelection(shown, wanted);
    const show = next !== "throttle" ? next.show : now >= shownAt + SELECTION_PERIOD_MS && wanted;
    if (show !== false && show !== shown) {
      shown = show;
      shownAt = now;
      changes.push([now, shown]);
    }
  };
  for (let now = 0; now <= end; now += 50) {
    const step = steps.find(([at]) => at === now);
    if (step) wanted = step[1];
    settle(now);
  }
  return changes;
}

it("shows a burst of new snapshots once, then the latest a period later", () => {
  const a = selection(["a"]);
  const ab = selection(["a", "b"]);
  const abc = selection(["a", "b", "c"]);
  const changes = run(
    [
      [0, a],
      [100, ab],
      [200, abc],
    ],
    3000,
  );
  expect(changes).toEqual([
    [0, a],
    [SELECTION_PERIOD_MS, abc],
  ]);
});

it("keeps an equal selection, so its figures keep their answers", () => {
  const shown = selection(["a"]);
  const next = nextSelection(shown, selection(["a"]));
  expect(next !== "throttle" && next.show).toBe(shown);
});

it("shows another session or a clear at once, never with the old snapshots", () => {
  const shown = selection(["a", "b"]);
  const cleared = selection(["a"], 2);
  expect(nextSelection(shown, cleared)).toEqual({ show: cleared });
  expect(nextSelection(shown, null)).toEqual({ show: null });
  const other = { ...selection(["c"]), campaignId: "other" };
  expect(nextSelection(shown, other)).toEqual({ show: other });
});
