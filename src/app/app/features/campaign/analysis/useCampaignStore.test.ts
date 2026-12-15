import { afterEach, expect, it, vi } from "vitest";
import type * as React from "react";

/** The cleanups of the effects that ran. */
const cleanups = vi.hoisted(() => [] as (() => void)[]);
// Run the hook as a function: the effect runs at once.
vi.mock("react", async (original) => ({
  ...(await original<typeof React>()),
  useEffect: (effect: () => (() => void) | void) => {
    const cleanup = effect();
    if (cleanup) cleanups.push(cleanup);
  },
}));
import { create } from "zustand";
import { campaignAnalysisState } from "./analysisState";
import type { CampaignAnalysisState } from "./analysisState";
import { campaignStoreApi } from "./campaignStoreWorker";
import type { SnapshotDescriptor } from "./descriptor";
import { Dir, fakeLocks } from "./fakePrivateFiles";
import { forgetCampaign, useCampaignStore } from "./useCampaignStore";
import type { StoringAnalysisWorkerClient } from "./workerClient";
import { analysisAdmission } from "./admission";
import { MEMORY_LIMIT_ERROR } from "./session";
import type { AnalysisStore } from "./session";
import type { CampaignSave } from "@/features/campaign/types";

let root = new Dir();
let quota = 1e9;
vi.stubGlobal("navigator", {
  storage: {
    getDirectory: async () => root,
    estimate: async () => ({ quota, usage: 0 }),
    persist: () => new Promise(() => {}),
  },
  locks: fakeLocks(),
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  root = new Dir();
  quota = 1e9;
  vi.useRealTimers();
});

/** Wait for the private files, which answer within a few ticks, not vi.waitFor's 50 ms poll. */
const until = (check: () => void) => vi.waitFor(check, { interval: 1 });

const descriptor = (id: string) =>
  ({ id, campaignId: "c", dateSort: 15000101 + id.charCodeAt(0) }) as SnapshotDescriptor;

/**
 * A tab of the campaign: its analysis state, and a worker whose snapshot of
 * a point is its ID. Its analysis holds `limit` snapshots.
 */
function tab(limit = 100) {
  const held = new Set<string>();
  const store = {
    append: (_generation: number, data: Uint8Array) => {
      if (held.size >= limit) throw Object.assign(Error(), { name: MEMORY_LIMIT_ERROR });
      const id = new TextDecoder().decode(data);
      held.add(id);
      return { descriptor: descriptor(id), duplicate: false, memory: {} };
    },
    snapshot: (id: string) => {
      if (!held.has(id)) throw Error("not held");
      return { descriptor: descriptor(id), data: new TextEncoder().encode(id) };
    },
    memory: () => ({ bufferBytes: 0 }),
  } as unknown as AnalysisStore;
  const api = campaignStoreApi(Promise.resolve(store), "eu4");
  const analysis = {
    generation: () => 1,
    claim: vi.fn(),
    restore: async (campaignId: string) => ({
      generation: 1,
      reply: await api.restore(1, campaignId, limit),
    }),
    persist: vi.fn(api.persist),
    forget: api.forget,
    remove: async (ids: string[]) => ids.forEach((id) => held.delete(id)),
  };
  const history = create<CampaignAnalysisState>()((set) => campaignAnalysisState(set));
  /** A save that this tab read, from an upload with this save ID if given. */
  const read = (id: string, upload?: string) => {
    held.add(id);
    history.getState().add([descriptor(id)], {}, upload ? { [upload]: id } : {});
  };
  const open = (game = "eu4") =>
    useCampaignStore({
      history,
      analysis: analysis as unknown as StoringAnalysisWorkerClient<AnalysisStore>,
      game,
      playthroughId: "c",
    });
  /** Delete, while the campaign lists these uploads. */
  const forget = (listed: string[] = []) =>
    forgetCampaign(
      history,
      analysis as unknown as StoringAnalysisWorkerClient<AnalysisStore>,
      "c",
      listed.map((saveId) => ({ source: { kind: "upload", saveId } }) as CampaignSave),
    );
  const kept = () =>
    Object.entries(history.getState().points).flatMap(([id, x]) => (x.kept ? [id] : []));
  return { history, analysis, read, open, forget, kept };
}

/** The points that a new visit restores. */
async function restored() {
  const visit = tab();
  visit.open();
  await until(() => expect(visit.history.getState().stored?.state).toBe("ready"));
  return visit.history.getState().snapshots.map((x) => x.id);
}

it("keeps a new point once, and deletes a kept point that the tab removes", async () => {
  vi.useFakeTimers();
  const one = tab();
  one.open();
  await until(() => expect(one.history.getState().stored?.state).toBe("ready"));
  one.read("a");
  one.read("b");
  await vi.advanceTimersByTimeAsync(1000);
  await until(() => expect(one.kept()).toEqual(["a", "b"]));
  expect(one.analysis.persist).toHaveBeenCalledOnce();

  // A later save of the date replaced b, say.
  one.history.getState().forget(["b"]);
  await vi.advanceTimersByTimeAsync(1000);
  await until(() => expect(one.analysis.persist).toHaveBeenCalledTimes(2));
  expect(one.analysis.persist).toHaveBeenLastCalledWith("c", { points: [], removed: ["b"] });
});

it("keeps a Delete in another tab: a restored point is never written again", async () => {
  vi.useFakeTimers();
  const seed = tab();
  seed.open();
  await until(() => expect(seed.history.getState().stored).not.toBeNull());
  seed.read("a");
  await vi.advanceTimersByTimeAsync(1000);
  await until(() => expect(seed.kept()).toEqual(["a"]));

  const two = tab();
  two.open();
  await until(() => expect(two.kept()).toEqual(["a"]));
  expect(two.history.getState().analysisEnabledCampaigns).toContain("c");
  const one = tab();
  one.open();
  await until(() => expect(one.kept()).toEqual(["a"]));
  await one.forget();
  expect(one.history.getState().snapshots).toEqual([]);

  // The other tab still shows a, and keeps its next point.
  two.read("b");
  await vi.advanceTimersByTimeAsync(1000);
  await until(() => expect(two.kept()).toEqual(["a", "b"]));
  vi.useRealTimers();
  expect(await restored()).toEqual(["b"]);
});

it("keeps a Delete when a write of this tab waits behind it", async () => {
  vi.useFakeTimers();
  const one = tab();
  one.open();
  await until(() => expect(one.history.getState().stored?.state).toBe("ready"));
  // A watched write, say, that no file holds.
  one.read("w");
  // A restore in another tab holds the lock, so the Forget and the write wait in turn.
  let release = () => {};
  const other = new Promise<void>((resolve) => (release = resolve));
  void navigator.locks.request("campaigns eu4", () => other);
  // The Forget's reply reaches this tab after the write's, as when the tab is busy.
  const forget = one.analysis.forget;
  one.analysis.forget = async (campaignId) => {
    await forget(campaignId);
    await one.analysis.persist.mock.results.at(-1)?.value;
  };
  const deleting = one.forget();
  await vi.advanceTimersByTimeAsync(1000);
  expect(one.analysis.persist).toHaveBeenCalledOnce();
  release();
  await deleting;
  await vi.advanceTimersByTimeAsync(1000);
  vi.useRealTimers();
  expect(await restored()).toEqual([]);
});

it("keeps the open files and uploads after a Delete, and writes them again", async () => {
  vi.useFakeTimers();
  const one = tab();
  one.open();
  await until(() => expect(one.history.getState().stored?.state).toBe("ready"));
  for (const id of ["file", "upload", "gone"]) one.read(id);
  one.history.setState({
    sources: { entry: { snapshotId: "file", version: { size: 1, lastModified: 1 } } },
    uploads: { save: { kind: "ready", snapshotId: "upload" } },
  });
  await vi.advanceTimersByTimeAsync(1000);
  await until(() => expect(one.kept()).toEqual(["file", "upload", "gone"]));

  await one.forget(["save"]);
  expect(one.history.getState().snapshots.map((x) => x.id)).toEqual(["file", "upload"]);
  expect(one.kept()).toEqual([]);
  await vi.advanceTimersByTimeAsync(1000);
  await until(() => expect(one.kept()).toEqual(["file", "upload"]));
  vi.useRealTimers();
  expect(await restored()).toEqual(["file", "upload"]);
});

it("deletes a kept upload that the campaign no longer lists", async () => {
  vi.useFakeTimers();
  const seed = tab();
  seed.open();
  await until(() => expect(seed.history.getState().stored?.state).toBe("ready"));
  seed.read("upload", "save");
  await vi.advanceTimersByTimeAsync(1000);
  await until(() => expect(seed.kept()).toEqual(["upload"]));
  vi.useRealTimers();

  // The upload is gone from the campaign, so its point has figures only.
  const visit = tab();
  visit.open();
  await until(() => expect(visit.kept()).toEqual(["upload"]));
  await visit.forget();
  expect(visit.history.getState().snapshots).toEqual([]);
  expect(await restored()).toEqual([]);
});

it("says that a restore stopped at the analysis bound, until a write does not fit", async () => {
  vi.useFakeTimers();
  const seed = tab();
  seed.open();
  await until(() => expect(seed.history.getState().stored).not.toBeNull());
  seed.read("a");
  seed.read("b");
  await vi.advanceTimersByTimeAsync(1000);
  await until(() => expect(seed.kept()).toEqual(["a", "b"]));

  const small = tab(1);
  small.open();
  await until(() => expect(small.history.getState().stored?.state).toBe("partial"));
  expect(small.kept()).toEqual(["b"]);
  small.read("c");
  await vi.advanceTimersByTimeAsync(1000);
  await until(() => expect(small.kept()).toEqual(["b", "c"]));
  expect(small.history.getState().stored?.state).toBe("partial");

  quota = 0;
  small.read("d");
  await vi.advanceTimersByTimeAsync(1000);
  await until(() => expect(small.history.getState().stored?.state).toBe("full"));
  expect(small.kept()).toEqual(["b", "c"]);
});

it("writes the change of the last second when the campaign closes", async () => {
  vi.useFakeTimers();
  const one = tab();
  one.open();
  await until(() => expect(one.history.getState().stored).not.toBeNull());
  one.read("a");
  for (const cleanup of cleanups.splice(0)) cleanup();
  await until(() => expect(one.analysis.persist).toHaveBeenCalledOnce());
  vi.useRealTimers();
  expect(await restored()).toEqual(["a"]);
});

it("does not claim the analysis for a campaign closed during its restore", async () => {
  const seed = tab();
  seed.open();
  await until(() => expect(seed.history.getState().stored).not.toBeNull());
  seed.read("a");
  for (const cleanup of cleanups.splice(0)) cleanup();
  await until(() => expect(seed.analysis.persist).toHaveBeenCalledOnce());
  // The write ends before the next tab reads the folder.
  await seed.analysis.persist.mock.results[0].value;

  // Another campaign opens while this one looks for its kept folder.
  const one = tab();
  one.open();
  for (const cleanup of cleanups.splice(0)) cleanup();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(one.analysis.claim).not.toHaveBeenCalled();
  expect(one.history.getState().snapshots).toEqual([]);
});

it("restores a campaign only from its own game", async () => {
  const eu4 = tab();
  eu4.open();
  await until(() => expect(eu4.history.getState().stored).not.toBeNull());
  eu4.read("a");
  for (const cleanup of cleanups.splice(0)) cleanup();
  await until(() => expect(eu4.analysis.persist).toHaveBeenCalledOnce());
  // The write ends before the next tab reads the folder.
  await eu4.analysis.persist.mock.results[0].value;

  // The same ID in another game is another campaign, with nothing kept.
  const eu5 = tab();
  eu5.open("eu5");
  await until(() => expect(eu5.history.getState().stored?.state).toBe("ready"));
  expect(eu5.history.getState().snapshots).toEqual([]);
});

it("restores a campaign that the player stopped during its restore once reading resumes", async () => {
  const seed = tab();
  seed.open();
  await until(() => expect(seed.history.getState().stored).not.toBeNull());
  seed.read("a");
  for (const cleanup of cleanups.splice(0)) cleanup();
  await until(() => expect(seed.analysis.persist).toHaveBeenCalledOnce());
  // The write ends before the next tab reads the folder.
  await seed.analysis.persist.mock.results[0].value;

  // An import holds the lease while the player stops reading.
  const lease = analysisAdmission().acquireImport();
  const visit = tab();
  const restore = vi.spyOn(visit.analysis, "restore");
  visit.open();
  await until(() => expect(visit.analysis.claim).toHaveBeenCalled());
  visit.history.getState().pauseAnalysis("c");
  lease.release();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(restore).not.toHaveBeenCalled();

  visit.history.getState().enableAnalysis("c");
  await until(() => expect(visit.history.getState().snapshots.map((x) => x.id)).toEqual(["a"]));
});

it("drops the deleted points from the page when their files cannot be deleted", async () => {
  const one = tab();
  one.read("a");
  one.analysis.forget = async () => {
    throw Error("The campaign's files are locked");
  };
  await expect(one.forget()).rejects.toThrow("locked");
  // The analysis no longer holds them, so the page does not list them.
  expect(one.history.getState().snapshots).toEqual([]);
});
