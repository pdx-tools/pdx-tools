import { renderToString } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { GameSession, useGameSession } from "./gameSession";
import type { GameSave, LoadRequest, SessionGame } from "./gameSession";

const emit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/events", () => ({ emitEvent: emit }));
vi.mock("@/lib/captureException", () => ({ captureException: vi.fn() }));
vi.mock("@/components/atlas/colorScheme", () => ({ mapTheme: () => ({}) }));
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

type Input = { kind: "file"; name: string };
type Source = { save: Input };
type Save = GameSave<string>;

const input = (name: string): Input => ({ kind: "file", name });
const [previous, next] = [input("previous"), input("next")];

/** Every save that opened in the workers and is not disposed of */
let open: string[];
const load = vi.fn<(request: LoadRequest<Input, Source, string>) => Promise<Save | null>>();
const terminate = vi.fn();
const show = vi.fn(async () => {});
const placeCamera = vi.fn(async () => {});

function fakeSave({ name }: Input, steps: Partial<Save> = {}): Save {
  open.push(name);
  return {
    prepare: async () => name,
    show,
    placeCamera,
    dispose: () => void open.splice(open.indexOf(name), 1),
    ...steps,
  };
}

const game: SessionGame<Input, Source, string> = {
  game: "eu5",
  isSame: (a, b) => a.name === b.name,
  readSave: async (save) => ({ save }),
  createWorkers: () => ({ load, terminate }),
};

const success = (data: string) => ({ status: "success", data, stepping: false });

async function openSession() {
  const session = new GameSession(game, previous);
  session.host.attach({} as HTMLElement);
  await vi.waitFor(() => expect(session.getSnapshot()).toEqual(success("previous")));
  return session;
}

beforeEach(() => {
  vi.clearAllMocks();
  open = [];
  load.mockReset().mockImplementation(async ({ source }) => fakeSave((await source).save));
});

it("renders without a session, as with a new one", () => {
  let snapshot;
  function Page() {
    const { host, step: _step, ...rest } = useGameSession(game, next);
    expect(host).toBeNull();
    snapshot = rest;
    return null;
  }
  renderToString(<Page />);
  expect(new GameSession(game, next).getSnapshot()).toEqual(snapshot);
});

it("frees the open save, then waits for the next to show before the page goes to it", async () => {
  const session = await openSession();
  expect(show).toHaveBeenCalledBefore(placeCamera);
  const display = Promise.withResolvers<void>();
  load.mockImplementationOnce(async () => {
    expect(open).toEqual([]);
    return fakeSave(next, { show: () => display.promise });
  });
  const complete = vi.fn();
  const step = session.step(next).then(complete);
  await vi.waitFor(() => expect(open).toEqual(["next"]));
  expect(complete).not.toHaveBeenCalled();
  expect(session.getSnapshot()).toEqual({ ...success("previous"), stepping: true });
  display.resolve();
  await step;

  expect(session.getSnapshot()).toEqual(success("next"));
  const parse = { kind: "Save parsed", game: "eu5", source: "local" };
  expect(emit.mock.calls).toEqual([[{ ...parse, step: false }], [{ ...parse, step: true }]]);
  // The map is kept, and so is its camera.
  expect(placeCamera).toHaveBeenCalledOnce();
  expect(terminate).not.toHaveBeenCalled();
  // The page keeps the session when it gets the next save, and not when it goes back.
  expect(session.shows(next)).toBe(true);
  expect(session.shows(previous)).toBe(false);
});

const failure = new Error("The save cannot be parsed");
const fails = () => Promise.reject(failure);
it.each([
  { stage: "load", failed: fails },
  { stage: "prepare", failed: async () => fakeSave(next, { prepare: fails }) },
  { stage: "show", failed: async () => fakeSave(next, { show: fails }) },
])("restores the open save before it rejects a step that fails in $stage", async ({ failed }) => {
  const session = await openSession();
  const recovery = Promise.withResolvers<Save>();
  load.mockImplementationOnce(failed).mockReturnValueOnce(recovery.promise);
  emit.mockClear();
  const rejected = vi.fn();
  const step = session.step(next).catch(rejected);
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(3));
  expect(rejected).not.toHaveBeenCalled();
  recovery.resolve(fakeSave(previous));
  await step;

  expect(rejected).toHaveBeenCalledWith(failure);
  expect(open).toEqual(["previous"]);
  // The reload of the open save is not a new parse.
  expect(emit).not.toHaveBeenCalled();
  expect(session.shows(previous)).toBe(true);
  expect(session.getSnapshot()).toEqual(success("previous"));
  expect(terminate).not.toHaveBeenCalled();
});

it("waits for a new map when the next save needs one", async () => {
  const session = await openSession();
  const replacement = Promise.withResolvers<Save>();
  load.mockResolvedValueOnce(null).mockReturnValueOnce(replacement.promise);
  const complete = vi.fn();
  const step = session.step(next).then(complete);
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(3));
  expect(complete).not.toHaveBeenCalled();
  expect(terminate).toHaveBeenCalledOnce();
  expect(load).toHaveBeenLastCalledWith(expect.objectContaining({ previous: "previous" }));
  replacement.resolve(fakeSave(next));
  await step;
  expect(session.getSnapshot()).toEqual(success("next"));
  expect(placeCamera).toHaveBeenCalledTimes(2);
});

it("restores the open save on another map if the new map fails", async () => {
  const session = await openSession();
  load.mockResolvedValueOnce(null).mockRejectedValueOnce(failure);
  emit.mockClear();
  await expect(session.step(next)).rejects.toBe(failure);

  expect(load.mock.calls.map(([{ map }]) => map !== null)).toEqual([true, false, true, true]);
  expect(emit).not.toHaveBeenCalled();
  expect(session.getSnapshot()).toEqual(success("previous"));
  expect(session.shows(previous)).toBe(true);
});

it("rejects a pending step and disposes of its save when the session ends", async () => {
  const session = await openSession();
  // Workers that end do not answer.
  const prepare = vi.fn(() => new Promise<never>(() => {}));
  load.mockImplementationOnce(async () => fakeSave(next, { prepare }));
  const rejection = expect(session.step(next)).rejects.toMatchObject({ name: "AbortError" });
  await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce());
  session.destroy();
  await rejection;
  expect(open).toEqual([]);
});

it("disposes of a save that loads after the session ends", async () => {
  const loading = Promise.withResolvers<Save>();
  load.mockReturnValueOnce(loading.promise);
  const session = new GameSession(game, previous);
  session.host.attach({} as HTMLElement);
  await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());

  session.destroy();
  expect(terminate).toHaveBeenCalledOnce();
  loading.resolve(fakeSave(previous));
  await vi.waitFor(() => expect(open).toEqual([]));
});
