import { expect, it, vi } from "vitest";
import { saveWorker } from "./game-adapter";

it("goes back after the jump that it is from, also when the jump is slow to start", async () => {
  const lookup = Promise.withResolvers<number>();
  let at = "start";
  const subscriptions = {
    onHoverDisplayUpdate: vi.fn(),
    onSelectionUpdate: vi.fn(),
    onBoxSelectRectUpdate: vi.fn(),
    onCursorHintUpdate: vi.fn(),
    onViewportChange: vi.fn(),
  };
  const game = saveWorker(
    { ...subscriptions, getLocationColorId: () => lookup.promise } as never,
    {
      ...subscriptions,
      view: async () => at,
      jumpToColorId: async (id: number) => void (at = `location ${id}`),
      returnToView: async (view: unknown) => void (at = String(view)),
    } as never,
    {} as never,
  );

  const before = game.mapView();
  void game.jumpToLocation(1, {} as never);
  const after = game.mapView();
  const back = before.then(game.returnToView);
  lookup.resolve(7);
  await back;
  expect(await after).toBe("location 7");
  expect(await game.mapView()).toBe("start");
});
