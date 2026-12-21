import { expect, it } from "vitest";
import { compatibleMapFrames, nearestMapFrame, mapTimelineBounds } from "./mapPlayback";
import type { Eu5SnapshotDescriptor } from "./analysisTypes";
const frame = (
  dateSort: number,
  id = String(dateSort),
  campaignId = "campaign",
  layoutKey = "layout",
) =>
  ({
    dateSort,
    id,
    campaignId,
    layoutKey,
  }) as unknown as Eu5SnapshotDescriptor;

it("isolates campaign and map layouts, and keeps each save of one date", () => {
  const a = frame(13600101, "a");
  const b = frame(13600401, "b");
  const frames = compatibleMapFrames(
    [
      a,
      frame(13600101, "z"),
      b,
      frame(13610101, "c", "other"),
      frame(13610101, "d", "campaign", "other"),
    ],
    "campaign",
    "layout",
  );
  expect(frames.map((x) => x.id)).toEqual(["a", "z", "b"]);
});
it("snaps arbitrary scrubbing to observed dates, including campaign ends", () => {
  const frames = [frame(13600101), frame(13600401), frame(13601001)];
  expect(nearestMapFrame(frames, { year: 1359, month: 1, day: 1 })).toBe(0);
  expect(nearestMapFrame(frames, { year: 1360, month: 3, day: 1 })).toBe(1);
  expect(nearestMapFrame(frames, { year: 1361, month: 1, day: 1 })).toBe(2);
});

it("keeps pending dates in the timeline range before any analysis completes", () => {
  const current = { year: 1360, month: 4, day: 1 };
  const early = { year: 1350, month: 1, day: 1 };
  const late = { year: 1370, month: 1, day: 1 };
  expect(mapTimelineBounds(current, [], [late, early])).toEqual({ start: early, end: late });
  expect(mapTimelineBounds(current, [frame(13600401)], [late, early])).toEqual({
    start: early,
    end: late,
  });
  expect(mapTimelineBounds(current, [], [])).toEqual({ start: current, end: current });
});
