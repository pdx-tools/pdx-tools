import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SaveGameInput } from "./engineStore";
import { terminateCurrentAnalysis } from "./analysisLifecycle";
import { createGameSessions } from "./gameSession";
import type { GameSave, LoadRequest } from "./gameSession";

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
const home = (data: Input) => ({ kind: "eu5", data }) as unknown as SaveGameInput;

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

const sessions = createGameSessions<Input, Source, string>({
  game: "eu5",
  isSame: (a, b) => a.name === b.name,
  inputOf: (value) => (value as { data: Input } | null)?.data ?? null,
  readSave: async (save) => ({ save }),
  createWorkers: () => ({ load, terminate }),
});

const shown = () => sessions.activeStore();

async function openSession(save = previous) {
  const session = sessions.get(save);
  session.claim(save);
  session.host.attach({} as HTMLElement);
  await vi.waitFor(() => expect(shown()).toBe(save.name));
  return session;
}

beforeEach(() => {
  vi.clearAllMocks();
  open = [];
  load.mockReset().mockImplementation(async ({ source }) => fakeSave((await source).save));
});
afterEach(() => sessions.terminate());

it("renders without a session, as with a new one", () => {
  let snapshot;
  function Page() {
    const { host, ...rest } = sessions.useSession(next);
    expect(host).toBeNull();
    snapshot = rest;
    return null;
  }
  renderToString(<Page />);
  expect(sessions.find(next)).toBeNull();
  expect(sessions.get(next).getSnapshot()).toEqual(snapshot);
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
  const step = sessions.step(next).then(complete);
  await vi.waitFor(() => expect(open).toEqual(["next"]));
  expect(complete).not.toHaveBeenCalled();
  // The page of the open save keeps the session while the step loads.
  expect(sessions.find(previous)).toBe(session);
  expect(shown()).toBe("previous");
  display.resolve();
  await step;

  expect(shown()).toBe("next");
  const parse = { kind: "Save parsed", game: "eu5", source: "local" };
  expect(emit.mock.calls).toEqual([[{ ...parse, step: false }], [{ ...parse, step: true }]]);
  // The map is kept, and so is its camera.
  expect(placeCamera).toHaveBeenCalledOnce();
  terminateCurrentAnalysis({ from: home(previous), to: home(next) });
  expect(sessions.get(next)).toBe(session);
  expect(terminate).not.toHaveBeenCalled();

  // Once the page of the next save claims the session, it is only for that save.
  session.claim(next);
  expect(sessions.find(previous)).toBeNull();
  expect(sessions.find(next)).toBe(session);
});

it.each([
  // The root resets the home save on each route other than the home page. The
  // effect of that reset runs after the effect of the page that made the session.
  { change: "leaves no save", from: null, to: null, ends: false },
  { change: "leaves a save of another session", from: home(next), to: null, ends: false },
  { change: "goes to no save", from: home(previous), to: null, ends: true },
  { change: "goes to another save", from: home(previous), to: home(next), ends: true },
])("when the home page $change, ends: $ends", async ({ from, to, ends }) => {
  const session = await openSession();
  terminateCurrentAnalysis({ from, to });
  expect(sessions.find(previous)).toBe(ends ? null : session);
  expect(terminate).toHaveBeenCalledTimes(ends ? 1 : 0);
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
  const step = sessions.step(next).catch(rejected);
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(3));
  expect(rejected).not.toHaveBeenCalled();
  recovery.resolve(fakeSave(previous));
  await step;

  expect(rejected).toHaveBeenCalledWith(failure);
  expect(open).toEqual(["previous"]);
  // The reload of the open save is not a new parse.
  expect(emit).not.toHaveBeenCalled();
  expect(sessions.find(next)).toBeNull();
  expect(shown()).toBe("previous");
  expect(sessions.get(previous)).toBe(session);
  expect(terminate).not.toHaveBeenCalled();
});

it("waits for a new map when the next save needs one", async () => {
  await openSession();
  const replacement = Promise.withResolvers<Save>();
  load.mockResolvedValueOnce(null).mockReturnValueOnce(replacement.promise);
  const complete = vi.fn();
  const step = sessions.step(next).then(complete);
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(3));
  expect(complete).not.toHaveBeenCalled();
  expect(terminate).toHaveBeenCalledOnce();
  expect(load).toHaveBeenLastCalledWith(expect.objectContaining({ previous: "previous" }));
  replacement.resolve(fakeSave(next));
  await step;
  expect(shown()).toBe("next");
  expect(placeCamera).toHaveBeenCalledTimes(2);
});

it("restores the open save on another map if the new map fails", async () => {
  await openSession();
  load.mockResolvedValueOnce(null).mockRejectedValueOnce(failure);
  emit.mockClear();
  await expect(sessions.step(next)).rejects.toBe(failure);

  expect(load.mock.calls.map(([{ map }]) => map !== null)).toEqual([true, false, true, true]);
  expect(emit).not.toHaveBeenCalled();
  expect(shown()).toBe("previous");
  expect(sessions.find(next)).toBeNull();
});

it("rejects a pending step and disposes of its save when the analysis ends", async () => {
  await openSession();
  // Workers that end do not answer.
  const prepare = vi.fn(() => new Promise<never>(() => {}));
  load.mockImplementationOnce(async () => fakeSave(next, { prepare }));
  const rejection = expect(sessions.step(next)).rejects.toMatchObject({ name: "AbortError" });
  await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce());
  sessions.terminate();
  await rejection;
  expect(open).toEqual([]);
});

it("disposes of a save that another save overtook", async () => {
  const loading = Promise.withResolvers<Save>();
  load.mockReturnValueOnce(loading.promise);
  sessions.get(previous).host.attach({} as HTMLElement);
  await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());

  await openSession(next);
  expect(terminate).toHaveBeenCalledOnce();
  loading.resolve(fakeSave(previous));
  await vi.waitFor(() => expect(open).toEqual(["next"]));
  expect(shown()).toBe("next");
});
