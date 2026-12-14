import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type * as React from "react";

// One mounted component, as React keeps it: its hooks by call order, kept
// only by a render that commits, with the effects run after.
type Effect = { deps: unknown[]; cleanup?: void | (() => void) };
let hooks: unknown[] = [];
let next: unknown[] = [];
let effects: (() => void)[] = [];
const slot = <T>(make: (last: T | undefined) => T): T =>
  (next[next.length] = make(hooks[next.length] as T | undefined));
const same = (a: unknown[] | undefined, b: unknown[]) =>
  !!a && a.every((x, i) => Object.is(x, b[i]));

vi.mock("react", async (original) => ({
  ...(await original<typeof React>()),
  // A promise gives its value once settled, else it suspends.
  use: (promise: Promise<unknown> & { status?: string; value?: unknown }) => {
    if (promise.status === "fulfilled") return promise.value;
    promise.status ??= "pending";
    void promise.then((value) => Object.assign(promise, { status: "fulfilled", value }));
    throw promise;
  },
  useMemo: (make: () => unknown, deps: unknown[]) =>
    slot<{ deps: unknown[]; value: unknown }>((last) =>
      last && same(last.deps, deps) ? last : { deps, value: make() },
    ).value,
  useState: (initial: unknown) => {
    const state = slot<{ value: unknown; set: (value: unknown) => void }>(
      (last) => last ?? { value: initial, set: (value) => (state.value = value) },
    );
    return [state.value, state.set];
  },
  useEffect: (run: () => void | (() => void), deps: unknown[]) => {
    const last = hooks[next.length] as Effect | undefined;
    const effect = slot<Effect>(() => (last && same(last.deps, deps) ? last : { deps }));
    if (effect !== last)
      effects.push(() => {
        if (typeof last?.cleanup === "function") last.cleanup();
        effect.cleanup = run();
      });
  },
  useRef: (initial: unknown) => slot<{ current: unknown }>((last) => last ?? { current: initial }),
  startTransition: (update: () => void) => update(),
}));
import { useAnalysisQuery } from "./useAnalysisQuery";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  unmount();
  vi.useRealTimers();
});

function unmount() {
  for (const hook of hooks) {
    const cleanup = (hook as Partial<Effect>).cleanup;
    if (typeof cleanup === "function") cleanup();
  }
  hooks = [];
}

function setup() {
  const calls: { resolve: (reply: unknown) => void; reject: (error: Error) => void }[] = [];
  const query = vi.fn(
    (_call: { selection: { ids: string[] } }) =>
      new Promise((resolve, reject) => calls.push({ resolve, reject })),
  );
  let session = {};
  const client = { query, signal: () => session } as unknown as Parameters<
    typeof useAnalysisQuery
  >[0];
  const render = (ids: string[]) => {
    next = [];
    effects = [];
    try {
      const answer = useAnalysisQuery(client, {
        campaignId: "campaign",
        ids,
        queries: { world: { kind: "worldDevelopment" } },
      });
      hooks = next;
      effects.forEach((effect) => effect());
      return answer;
    } catch (thrown) {
      if (thrown instanceof Promise) return "suspended";
      throw thrown;
    }
  };
  const answered = async (at: number, world: number, snapshotIds: string[]) => {
    calls[at].resolve({ snapshotIds, outcome: { status: "ok", value: { world } } });
    await vi.advanceTimersByTimeAsync(0);
  };
  const clear = () => (session = {});
  return { calls, query, render, answered, clear };
}

const answer = (world: number, snapshotIds: string[]) => ({
  result: { world },
  snapshotIds,
  error: null,
});
const NONE = { result: null, snapshotIds: [], error: null };

it("keeps each answer for every figure of its snapshots until the session ends", async () => {
  const { calls, query, render, answered, clear } = setup();
  expect(render(["a"])).toBe("suspended");
  await answered(0, 1, ["a"]);
  expect(render(["a"])).toEqual(answer(1, ["a"]));

  // Another figure of the same snapshots has the answer at once.
  unmount();
  expect(render(["a"])).toEqual(answer(1, ["a"]));
  expect(query).toHaveBeenCalledOnce();

  // A clear asks again; a reply that the clear made stale is no answer.
  clear();
  expect(render(["a"])).toBe("suspended");
  calls[1].resolve({ snapshotIds: [], outcome: { status: "stale" } });
  await vi.advanceTimersByTimeAsync(0);
  expect(render(["a"])).toEqual(NONE);

  // Without snapshots, nothing runs.
  unmount();
  expect(render([])).toEqual(NONE);
  expect(query).toHaveBeenCalledTimes(2);
});

it("shows a failure without asking again until the next figure mounts", async () => {
  const { calls, query, render, answered } = setup();
  expect(render(["a"])).toBe("suspended");
  calls[0].reject(Error("lost"));
  await vi.advanceTimersByTimeAsync(0);
  const failed = { ...NONE, error: "Error: lost" };
  expect(render(["a"])).toEqual(failed);
  expect(render(["a"])).toEqual(failed);
  expect(query).toHaveBeenCalledOnce();

  unmount();
  expect(render(["a"])).toBe("suspended");
  await answered(1, 1, ["a"]);
  expect(render(["a"])).toEqual(answer(1, ["a"]));
});

it("asks at most once a second while the snapshots keep changing, then for the latest", async () => {
  const { calls, query, render } = setup();
  const show = async (ids: string[]) => {
    if (render(ids) !== "suspended") return;
    calls.at(-1)!.resolve({ snapshotIds: ids, outcome: { status: "ok", value: { world: 1 } } });
    await vi.advanceTimersByTimeAsync(0);
    render(ids);
  };
  await show(["a"]);

  // The first new snapshot is asked for at once; the rest of the burst waits its second.
  const asked = () => query.mock.calls.map(([call]) => call.selection.ids);
  for (const ids of [
    ["a", "b"],
    ["a", "b", "c"],
    ["a", "b", "c", "d"],
  ]) {
    await show(ids);
    await vi.advanceTimersByTimeAsync(100);
    await show(ids);
  }
  expect(asked()).toEqual([["a"], ["a", "b"]]);
  await vi.advanceTimersByTimeAsync(1000);
  await show(["a", "b", "c", "d"]);
  expect(asked()).toEqual([["a"], ["a", "b"], ["a", "b", "c", "d"]]);
});
