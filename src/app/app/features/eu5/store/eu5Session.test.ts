import { beforeEach, expect, it, vi } from "vitest";
import { campaignTransitions } from "@/features/campaign/transitions";
import { toPlaythroughId } from "@/features/campaign/types";
import type { Eu5Carry } from "../campaignCarry";
import { GameSession } from "@/features/engine/gameSession";
import { eu5Game } from "./eu5Session";
import type { Eu5Store } from "./eu5Store";
import type { Eu5SaveData, Eu5SaveInput } from "./types";

const mocks = vi.hoisted(() => ({ start: vi.fn(), load: vi.fn(), open: vi.fn() }));

vi.mock("@/lib/canvas_courier", () => ({
  CanvasCourierHost: class {
    constructor(
      _className: string,
      private onSurface: (surface: unknown, transport: unknown) => void,
    ) {}
    attach() {
      this.onSurface({ offscreen: {} }, { currentSize: () => ({}), inputConfig: {} });
    }
    renew() {
      this.attach();
    }
    dispose() {}
  },
}));
vi.mock("@/lib/captureException", () => ({ captureException: vi.fn() }));
vi.mock("@/components/atlas/colorScheme", () => ({ mapTheme: () => ({}) }));
vi.mock("@/lib/events", () => ({ emitEvent: vi.fn() }));
vi.mock("../game-adapter", () => ({
  Eu5GameAdapter: {
    create: () => ({ start: mocks.start, load: mocks.load, terminate: () => {} }),
  },
}));
vi.mock("../ui-engine", () => ({
  readSaveData: async (save: Eu5SaveInput) => ({ save, data: new Blob() }),
  openEngine: mocks.open,
}));

const save = (saveId: string): Eu5SaveInput => ({
  kind: "server",
  saveId,
  name: `${saveId}.eu5`,
  uploaderId: null,
});
const game = { show: vi.fn(async () => {}), release: vi.fn(), fitWorldRect: vi.fn() };
const selectPlayers = vi.fn(async () => {});
const setMapNamesVisible = vi.fn();
const carryIn = vi.fn(async () => {});

const opened = (players: string[]) => ({
  engine: {
    trigger: { carryIn, setMapNamesVisible },
    commands: { selectPlayers },
    destroy: () => {},
    getState: () => ({ ownerBordersEnabled: false, mapNamesVisible: false }),
    subscribe: () => () => {},
  },
  saveDate: { year: 1400, month: 1, day: 1 },
  playthroughId: "campaign",
  playthroughName: "Campaign",
  multiplayer: false,
  players: players.map((name) => ({ name })),
});

let session: GameSession<Eu5SaveInput, Eu5SaveData, Eu5Store>;

const shown = () => {
  const snapshot = session.getSnapshot();
  return snapshot.status === "success" ? snapshot.data.getState() : null;
};

async function openSession() {
  session = new GameSession(eu5Game, save("previous"));
  session.host.attach({} as HTMLElement);
  await vi.waitFor(() => expect(session.getSnapshot().status).toBe("success"));
}

/** Step to another save of the campaign, as the page does. */
async function stepWith(carry: Partial<Eu5Carry>) {
  const payload: Eu5Carry = {
    view: {
      paint: { kind: "mode", mode: "markets" },
      date: undefined,
      filter: [],
      focus: undefined,
    },
    viewport: null,
    insetOpen: false,
    mapNames: true,
    ...carry,
  };
  const transition = campaignTransitions.begin("next")!;
  transition.preserveView(toPlaythroughId("campaign")!, { game: "eu5", payload });
  await session.step(save("next"));
  transition.complete();
  expect(carryIn).toHaveBeenCalledExactlyOnceWith(payload.view, payload.inspection?.click);
  expect(setMapNamesVisible).toHaveBeenCalledExactlyOnceWith(payload.mapNames);
  return shown();
}

beforeEach(() => {
  vi.clearAllMocks();
  campaignTransitions.failed();
  mocks.start.mockReset().mockResolvedValue(game);
  mocks.load.mockReset().mockResolvedValue(game);
  mocks.open.mockReset().mockResolvedValue(opened([]));
});

const viewport = { x: 1, y: 2, width: 3, height: 4 };

it("carries a map click and the view to a save on the same map, whose camera stays", async () => {
  await openSession();
  game.show.mockClear();
  const click = { kind: "update" as const, locationIdx: 42, modifiers: 1 };
  const state = await stepWith({ viewport, inspection: { click } });

  expect(state?.input).toEqual(save("next"));
  expect(game.show).toHaveBeenCalledOnce();
  expect(mocks.open).toHaveBeenLastCalledWith(game, {
    mapNamesVisible: false,
    ownerBordersEnabled: false,
  });
  expect(game.fitWorldRect).not.toHaveBeenCalled();
});

it("carries the view to a new map, then moves its camera", async () => {
  await openSession();
  mocks.load.mockResolvedValueOnce(null);
  const state = await stepWith({ viewport, insetOpen: true });

  expect(state?.insetOpen).toBe(true);
  // A new map shows the borders, whatever the map before it did.
  expect(mocks.open).toHaveBeenLastCalledWith(game, { mapNamesVisible: false });
  expect(game.fitWorldRect).toHaveBeenCalledExactlyOnceWith(viewport);
  expect(carryIn).toHaveBeenCalledBefore(game.fitWorldRect);
});

it("opens a group's save on the players, and a step keeps the carried view", async () => {
  mocks.open.mockResolvedValue(opened(["a", "b"]));
  await openSession();
  expect(selectPlayers).toHaveBeenCalledOnce();
  expect(shown()).toMatchObject({
    openedOnPlayers: true,
    insetOpen: true,
  });

  // Nothing was selected before the step, and nothing is after it.
  const state = await stepWith({});
  expect(selectPlayers).toHaveBeenCalledOnce();
  expect(state?.openedOnPlayers).toBe(false);
});

it("opens a single player save with nothing selected", async () => {
  mocks.open.mockResolvedValue(opened(["a"]));
  await openSession();
  expect(selectPlayers).not.toHaveBeenCalled();
});

it("releases a save that fails before it has an engine", async () => {
  await openSession();
  mocks.open.mockRejectedValueOnce(new Error("No metadata"));
  await expect(session.step(save("next"))).rejects.toThrow("No metadata");
  expect(game.release).toHaveBeenCalledOnce();
  expect(shown()?.input).toEqual(save("previous"));
});
