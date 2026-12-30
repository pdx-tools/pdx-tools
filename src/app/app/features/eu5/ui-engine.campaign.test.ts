import { expect, it, vi } from "vitest";
import { Eu5UIEngine } from "./ui-engine";
import type { GameInstance, PaletteGradients, TimelineData } from "./game-adapter";
import type { Eu5Carry } from "./campaignCarry";

const listening = {
  queries: {},
  commands: {},
  onHoverDisplayUpdate: vi.fn(),
  onSelectionUpdate: vi.fn(),
  onBoxSelectRectUpdate: vi.fn(),
  onCursorHintUpdate: vi.fn(),
  onViewportChange: vi.fn(),
  startHoverTracking: vi.fn(),
  showMapNames: vi.fn(),
};

it("publishes the restored map mode, date, selection and gradient together", async () => {
  const date = { year: 1340, month: 1, day: 1 };
  const selection = { isPlayers: false };
  const restore = vi.fn(async () => ({
    change: { mapMode: "development", date, gradient: undefined },
    selection,
  }));
  const game = {
    ...listening,
    restoreCampaignView: restore,
  } as unknown as GameInstance;
  const timeline: TimelineData = {
    available: false,
    start: date,
    end: date,
    changeDays: [],
    changeCounts: [],
    notes: [],
  };
  const engine = new Eu5UIEngine(game, {} as PaletteGradients, timeline);
  const listener = vi.fn();
  engine.subscribe(listener);
  const carry: Eu5Carry = {
    mapMode: "development",
    viewport: null,
    filter: [],
    focusedLocation: null,
    insetOpen: true,
    mapNames: true,
  };
  await engine.trigger.restoreCampaignView(carry);
  expect(restore).toHaveBeenCalledExactlyOnceWith(carry);
  expect(listener).toHaveBeenCalledTimes(1);
  expect(engine.state).toMatchObject({
    currentMapMode: "development",
    timelineDate: date,
    timelineMapDate: date,
    selectionState: selection,
    selectionRevision: 1,
    mapModeGradient: null,
  });
});

it.each(["selectMapMode", "restoreCampaignView"] as const)(
  "drops a date that waits when %s brings back the save date",
  async (trigger) => {
    const [start, middle, end] = [1337, 1400, 1500].map((year) => ({ year, month: 1, day: 1 }));
    const drawn = Promise.withResolvers<void>();
    const setTimelineDate = vi.fn(async (date: typeof end) => {
      await drawn.promise;
      return { mapMode: "political", date };
    });
    // The worker answers in turn, so the save date comes after the date that it is drawing.
    const change = { mapMode: "control", date: end };
    const game = {
      ...listening,
      setTimelineDate,
      setMapMode: () => drawn.promise.then(() => change),
      restoreCampaignView: () => drawn.promise.then(() => ({ change, selection: null })),
    } as unknown as GameInstance;
    const engine = new Eu5UIEngine(game, {} as PaletteGradients, {
      available: true,
      start,
      end,
      changeDays: [],
      changeCounts: [],
      notes: [],
    });
    engine.trigger.setTimelineDate(start);
    engine.trigger.setTimelineDate(middle);
    const back =
      trigger === "selectMapMode"
        ? engine.trigger.selectMapMode("control")
        : engine.trigger.restoreCampaignView({
            mapMode: "control",
            filter: [],
            focusedLocation: null,
            isSameSave: true,
          });
    drawn.resolve();
    await back;
    await vi.waitFor(() =>
      expect(engine.state).toMatchObject({ currentMapMode: "control", timelineDate: end }),
    );
    expect(setTimelineDate).toHaveBeenCalledExactlyOnceWith(start);
  },
);
