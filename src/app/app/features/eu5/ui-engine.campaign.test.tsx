import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { Eu5DateComponents, LastingFilter, MapMode, Paint, View } from "@/wasm/wasm_eu5";
import { Eu5UndoProvider } from "./Eu5UndoProvider";
import { Eu5UIEngine } from "./ui-engine";
import type { GameInstance, PaletteGradients } from "./game-adapter";
import type { MapReply, ReplyListener } from "./workers/game/game-module";

/** What the page gives Undo, and what Undo calls to go back */
const page = vi.hoisted(() => ({
  engine: null as unknown,
  nav: null as unknown,
  restore: null as ((view: unknown) => Promise<void>) | null,
}));
vi.mock("@/components/atlas/Undo", () => ({
  UndoProvider: (props: { restore: (view: unknown) => Promise<void> }) => {
    page.restore = props.restore;
    return null;
  },
}));
vi.mock("@/components/panel/nav", () => ({ usePanelNav: () => page.nav }));
vi.mock("./history/context", () => ({ useMapHistory: () => null }));
vi.mock("./store", () => ({
  useEu5Engine: () => page.engine,
  useEu5Paint: () => null,
  useEu5SelectionState: () => null,
  useEu5Timelapse: () => ({ status: "idle" }),
  useEu5TimelineDate: () => null,
}));

const [start, middle, end] = [1337, 1400, 1500].map((year) => ({ year, month: 1, day: 1 }));

const selectionOf = (filter: LastingFilter): MapReply["selection"] => ({
  isEmpty: filter.length === 0,
  filter,
  isPlayers: false,
  focusedLocation: undefined,
  focusedLocationDisplayName: undefined,
  scopeDisplayName: undefined,
  activeProfile: undefined,
});

const replyOf = (
  order: number,
  mode: MapMode,
  date: Eu5DateComponents,
  of: Partial<MapReply> = {},
): MapReply => ({
  order,
  date,
  mapMode: mode,
  paint: { kind: "mode", mode },
  key: undefined,
  gradient: undefined,
  selection: selectionOf([]),
  selectionGeneration: 0,
  isPick: false,
  press: null,
  ...of,
});

const viewOf = (mode: MapMode): View => ({
  paint: { kind: "mode", mode },
  date: undefined,
  filter: [],
  focus: undefined,
});

/** An engine over a worker that answers with these, and the way for the worker to push a pick */
function engineOf(game: Partial<GameInstance>) {
  let push: ReplyListener = () => {};
  const listening = {
    queries: {},
    commands: {},
    onHoverDisplayUpdate: vi.fn(),
    onReply: (listener: ReplyListener) => void (push = listener),
    onBoxSelectRectUpdate: vi.fn(),
    onCursorHintUpdate: vi.fn(),
    onViewportChange: vi.fn(),
    startHoverTracking: vi.fn(),
    showMapNames: vi.fn(),
  };
  const engine = new Eu5UIEngine(
    { ...listening, ...game } as unknown as GameInstance,
    {} as PaletteGradients,
    { available: true, start, end, changeDays: [], changeCounts: [], notes: [] },
  );
  return { engine, push: (reply: MapReply) => push(reply) };
}

it("publishes all of a view together, whose land is no pick of the reader", async () => {
  const selection = selectionOf([]);
  const reply = replyOf(1, "political", middle, { selection, selectionGeneration: 1 });
  const { engine } = engineOf({ restoreView: async () => reply });
  const listener = vi.fn();
  engine.subscribe(listener);
  await engine.trigger.restoreView(viewOf("political"));
  expect(listener).toHaveBeenCalledTimes(1);
  expect(engine.state).toMatchObject({
    paint: reply.paint,
    timelineDate: middle,
    timelineMapDate: middle,
    selectionState: selection,
    selectionRevision: 1,
    userSelectionRevision: 0,
  });
});

it.each(["paint", "restoreView"] as const)(
  "drops a date that waits when %s brings back the save date",
  async (trigger) => {
    const paint: Paint = { kind: "price", good: "cloth" };
    const drawn = Promise.withResolvers<void>();
    const setTimelineDate = vi.fn(async (date: Eu5DateComponents) => {
      await drawn.promise;
      return replyOf(1, "political", date);
    });
    // The worker answers in turn, so the save date comes after the date that it is drawing.
    const back = vi.fn<(asked: Paint | View) => Promise<MapReply>>(() =>
      drawn.promise.then(() => replyOf(2, "markets", end, { paint })),
    );
    const { engine } = engineOf({ setTimelineDate, paint: back, restoreView: back });
    engine.trigger.setTimelineDate(start);
    engine.trigger.setTimelineDate(middle);
    const view = { ...viewOf("markets"), paint };
    const done =
      trigger === "paint" ? engine.trigger.paint(paint) : engine.trigger.restoreView(view);
    drawn.resolve();
    await done;
    await vi.waitFor(() =>
      expect(engine.state).toMatchObject({ paint, currentMapMode: "markets", timelineDate: end }),
    );
    expect(setTimelineDate).toHaveBeenCalledExactlyOnceWith(start);
    expect(back.mock.lastCall?.[0]).toEqual(trigger === "paint" ? paint : view);
  },
);

it("keeps the pick of a click that overtakes Undo, and the page that it opened", async () => {
  const drawn = Promise.withResolvers<MapReply>();
  const { engine, push } = engineOf({ restoreView: () => drawn.promise });
  const trail = { steps: [], root: "country 1", isCompared: false };
  const follow = vi.fn();
  page.engine = engine;
  page.nav = { path: [], trail, follow };
  renderToStaticMarkup(<Eu5UndoProvider>{null}</Eu5UndoProvider>);
  const undone = page.restore!({ pick: { filter: [] }, mode: viewOf("political").paint, trail });

  const selection = selectionOf([{ include: { kind: "world" } }]);
  push(replyOf(2, "political", end, { selection, selectionGeneration: 1, isPick: true }));
  drawn.resolve(replyOf(1, "political", end));
  await expect(undone).rejects.toMatchObject({ name: "AbortError" });
  expect(engine.state).toMatchObject({ selectionState: selection, userSelectionRevision: 1 });
  expect(follow).not.toHaveBeenCalled();
});
