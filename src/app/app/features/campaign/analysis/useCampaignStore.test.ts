import { afterEach, expect, it, vi } from "vitest";
import type * as React from "react";

// Run the hook as a function: the effect runs at once.
vi.mock("react", async (original) => ({
  ...(await original<typeof React>()),
  useEffect: (effect: () => void) => void effect(),
}));
import { create } from "zustand";
import { campaignAnalysisState } from "./analysisState";
import type { CampaignAnalysisState } from "./analysisState";
import { campaignDir } from "./campaignStore";
import type { KeptPoint } from "./campaignStore";
import { campaignStoreApi } from "./campaignStoreWorker";
import type { SnapshotDescriptor } from "./descriptor";
import { Dir } from "./fakePrivateFiles";
import { forgetCampaign, useCampaignStore } from "./useCampaignStore";
import type { StoringAnalysisWorkerClient } from "./workerClient";
import type { AnalysisStore } from "./session";

let root = new Dir();
vi.stubGlobal("navigator", {
  storage: {
    getDirectory: async () => root,
    estimate: async () => ({ quota: 1e9, usage: 0 }),
    persisted: async () => false,
    persist: () => new Promise(() => {}),
  },
  locks: { request: (_name: string, run: () => Promise<unknown>) => run() },
});
afterEach(() => {
  root = new Dir();
});

const history = () => create<CampaignAnalysisState>()((set) => campaignAnalysisState(set));

const client = (restore: () => Promise<unknown>) => {
  const persist = vi.fn(async () => ({ status: "written", kept: 1, ids: ["a"], missing: 0 }));
  const analysis = {
    generation: () => 1,
    claim: () => {},
    restore,
    persist,
    forget: async () => {},
    remove: async () => {},
  } as unknown as StoringAnalysisWorkerClient<AnalysisStore>;
  return { analysis, persist };
};

it("restores the points that the worker kept under the campaign's game", async () => {
  const store = { snapshot: (id: string) => ({ data: new TextEncoder().encode(id) }) };
  const point: KeptPoint = {
    id: "a",
    seq: 0,
    date: { year: 1500, month: 1, day: 1 },
    parent: null,
    session: null,
    source: { kind: "dropped", name: "a.eu4" },
    sourceKeys: [],
  };
  const worker = campaignStoreApi(Promise.resolve(store as unknown as AnalysisStore), "eu4");
  await worker.persist("c", { nextSeq: 1, sessions: [], points: [point] }, 100);

  const restore = vi.fn(async () => ({ generation: 1, reply: { status: "none" } }));
  const { analysis } = client(restore);
  useCampaignStore({ history: history(), analysis, game: "eu4", playthroughId: "c" });
  await vi.waitFor(() => expect(restore).toHaveBeenCalledOnce());

  // The same ID in another game is another campaign, with nothing kept.
  const other = history();
  const elsewhere = vi.fn();
  const eu5 = client(elsewhere).analysis;
  useCampaignStore({ history: other, analysis: eu5, game: "eu5", playthroughId: "c" });
  await vi.waitFor(() => expect(other.getState().stored?.state).toBe("ready"));
  expect(elsewhere).not.toHaveBeenCalled();
});

it("writes this visit's points after a Forget of an unreadable index", async () => {
  vi.useFakeTimers();
  // The campaign's folder is there, but its index can't be read.
  await campaignDir("eu4", "c", true);
  const state = history();
  state.getState().add([{ id: "a", campaignId: "c", dateSort: 15100101 } as SnapshotDescriptor]);
  const { analysis, persist } = client(async () => ({
    generation: 1,
    reply: { status: "unreadable" },
  }));
  useCampaignStore({ history: state, analysis, game: "eu4", playthroughId: "c" });
  await vi.waitFor(() => expect(state.getState().stored?.state).toBe("unreadable"));
  expect(persist).not.toHaveBeenCalled();

  await forgetCampaign(state, analysis, "c");
  await vi.advanceTimersByTimeAsync(1000);
  expect(persist).toHaveBeenCalledOnce();
  expect(state.getState().stored).toMatchObject({ state: "ready", kept: 1 });
  expect(state.getState().points.a.kept).toBe(true);
  vi.useRealTimers();
});
