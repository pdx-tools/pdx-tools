import { expect, it, vi } from "vitest";
import { create } from "zustand";
import type { SnapshotDescriptor } from "./descriptor";
import type { AnalysisSink, FileCompletion, ImportOptions } from "./importScheduler";

const mocks = vi.hoisted(() => ({ importBatch: vi.fn() }));
vi.mock("./importScheduler", () => ({
  importBatch: (files: File[], _parser: unknown, sink: unknown, options: unknown) =>
    mocks.importBatch(files, options, sink),
}));
import { analysisAdmission } from "./admission";
import { campaignAnalysisState } from "./analysisState";
import type { AnalysisHistory, CampaignAnalysisState } from "./analysisState";
import { campaignAnalyzer } from "./analyzeCampaign";
import { localSaveRegistry } from "@/features/campaign/localSaves";
import type { LocalSaveEntry } from "@/features/campaign/localSaves";

const descriptor = (id: string, dateSort = 14441111) =>
  ({ id, campaignId: "campaign", dateSort }) as SnapshotDescriptor;
const done = {
  files: [],
  outcomes: { accepted: 0, duplicate: 0, failed: 0, refused: 0, unprocessed: 0, cancelled: 0 },
  failures: [],
  memoryFull: null,
};

it("downloads uploads a few at a time and tells a failed download from a failed read", async () => {
  const history = create<CampaignAnalysisState>()((set) => campaignAnalysisState(set));
  const download = vi.fn(async ({ saveId, name }: { saveId: string; name: string }) => {
    if (saveId === "lost") throw Error("offline");
    return new File([saveId], name);
  });
  const batches: string[][] = [];
  mocks.importBatch.mockImplementation(
    async (files: File[], options: ImportOptions<SnapshotDescriptor>) => {
      if (files.length) batches.push(files.map((file) => file.name));
      for (const file of files) {
        const completion: FileCompletion<SnapshotDescriptor> =
          file.name === "broken.eu4"
            ? { status: "failed", file, error: "bad save" }
            : { status: "accepted", file, descriptor: descriptor(`eu4:${file.name}`) };
        options.onFileComplete(completion);
      }
      return done;
    },
  );
  const analyze = campaignAnalyzer({
    history,
    analysis: {
      claim: () => {},
      generation: () => 1,
      signal: () => new AbortController().signal,
      append: vi.fn(),
      remove: vi.fn(),
    },
    parser: { refuse: () => null, start: vi.fn(), parse: vi.fn(), peakBytes: () => 0 },
    download,
  });
  const names = ["a", "b", "lost", "broken", "e"];
  await analyze(
    [],
    "campaign",
    names.map((saveId) => ({ saveId, name: `${saveId}.eu4` })),
  );

  // Four uploads download at a time; a failed download does not reach the parser.
  expect(batches).toEqual([["a.eu4", "b.eu4", "broken.eu4"], ["e.eu4"]]);
  const { uploads, progress, analyzingUploadIds } = history.getState();
  expect(uploads).toEqual({
    a: { kind: "ready", snapshotId: "eu4:a.eu4" },
    b: { kind: "ready", snapshotId: "eu4:b.eu4" },
    lost: { kind: "failed", reason: "download", error: "Error: offline" },
    broken: { kind: "failed", reason: "read", error: "bad save" },
    e: { kind: "ready", snapshotId: "eu4:e.eu4" },
  });
  expect(progress).toBeNull();
  expect(analyzingUploadIds).toEqual([]);
});

it("stops downloads when the player stops the analysis", async () => {
  const history = create<CampaignAnalysisState>()((set) => campaignAnalysisState(set));
  mocks.importBatch.mockReset().mockResolvedValue(done);
  const download = vi.fn(
    (_upload: unknown, signal: AbortSignal) =>
      new Promise<File>((_, reject) =>
        signal.addEventListener("abort", () => reject(new DOMException("Stopped", "AbortError"))),
      ),
  );
  const analyze = campaignAnalyzer({
    history,
    analysis: {
      claim: () => {},
      generation: () => 1,
      signal: () => new AbortController().signal,
      append: vi.fn(),
      remove: vi.fn(),
    },
    parser: { refuse: () => null, start: vi.fn(), parse: vi.fn(), peakBytes: () => 0 },
    download,
  });
  const running = analyze([], "campaign", [{ saveId: "a", name: "a.eu4" }]);
  await vi.waitFor(() => expect(download).toHaveBeenCalledOnce(), { interval: 1 });
  history.getState().cancel!();
  await running;
  expect(history.getState().uploads).toEqual({});
  expect(Object.keys(history.getState().pausedCampaigns)).toEqual(["campaign"]);
  expect(mocks.importBatch.mock.calls.every(([files]) => files.length === 0)).toBe(true);
});

it("stops downloads once another claim releases the session", async () => {
  const history = create<CampaignAnalysisState>()((set) => campaignAnalysisState(set));
  const session = new AbortController();
  session.abort();
  mocks.importBatch.mockReset().mockResolvedValue(done);
  const download = vi.fn();
  await campaignAnalyzer({
    history,
    analysis: {
      claim: () => {},
      generation: () => 1,
      signal: () => session.signal,
      append: vi.fn(),
      remove: vi.fn(),
    },
    parser: { refuse: () => null, start: vi.fn(), parse: vi.fn(), peakBytes: () => 0 },
    download,
  })([], "campaign", [{ saveId: "b", name: "b.eu4" }]);
  expect(download).not.toHaveBeenCalled();
});

/**
 * An analysis that keeps one snapshot for each date and refuses another of
 * a date, as the store does. Each file parses to its snapshot of `dates`.
 */
function oneForEachDate(dates: Record<string, number>, ...held: SnapshotDescriptor[]) {
  const stored = new Map(held.map((x) => [x.dateSort, x.id]));
  let busy = false;
  const remove = vi.fn(async (ids: string[]) => {
    // Another import cannot start while this one releases snapshots.
    try {
      analysisAdmission().acquireImport().release();
    } catch {
      busy = true;
    }
    for (const [date, id] of stored) if (ids.includes(id)) stored.delete(date);
  });
  mocks.importBatch
    .mockReset()
    .mockImplementation(
      async (
        files: File[],
        options: ImportOptions<SnapshotDescriptor>,
        sink: AnalysisSink<{ descriptor: SnapshotDescriptor }, SnapshotDescriptor>,
      ) => {
        for (const file of files) {
          const output = { descriptor: descriptor(`eu4:${file.name}`, dates[file.name]) };
          try {
            const { descriptor: added } = await sink.append(1, output, options.lease);
            options.onFileComplete({ status: "accepted", file, descriptor: added });
          } catch (error) {
            options.onFileComplete({ status: "failed", file, error: String(error) });
          }
        }
        return done;
      },
    );
  const analysis = {
    claim: () => {},
    generation: () => 1,
    signal: () => new AbortController().signal,
    append: async (_generation: number, { descriptor }: { descriptor: SnapshotDescriptor }) => {
      if (stored.has(descriptor.dateSort)) throw Error("Another save holds the date");
      stored.set(descriptor.dateSort, descriptor.id);
      return { descriptor, duplicate: false };
    },
    remove,
  };
  const analyze = (history: AnalysisHistory, entries: LocalSaveEntry[]) =>
    campaignAnalyzer({
      history,
      analysis,
      parser: { refuse: () => null, start: vi.fn(), parse: vi.fn(), peakBytes: () => 0 },
      releaseEarlierVersions: true,
    })(entries, "campaign");
  return { analyze, remove, busy: () => busy };
}

it("replaces the snapshot of its date that no file holds, such as a kept point's or an upload's", async () => {
  const history = create<CampaignAnalysisState>()((set) => campaignAnalysisState(set));
  // Kept by this browser, and an upload that the campaign list no longer shows.
  const kept = descriptor("eu4:kept", 14441111);
  const upload = descriptor("eu4:upload", 14451111);
  history.getState().add([kept, upload], {}, { up: upload.id });
  history.setState((x) => ({
    points: { ...x.points, [kept.id]: { name: "", watch: null, kept: true } },
  }));
  const entries = await localSaveRegistry.register("eu4", [
    { kind: "file", file: new File(["a"], "a.eu4") },
    { kind: "file", file: new File(["b"], "b.eu4") },
  ]);
  const { analyze, remove, busy } = oneForEachDate(
    { "a.eu4": 14441111, "b.eu4": 14451111 },
    kept,
    upload,
  );
  await analyze(history, entries);
  expect(remove.mock.calls).toEqual([[["eu4:kept"]], [["eu4:upload"]]]);
  expect(busy()).toBe(true);
  const state = history.getState();
  expect(state.snapshots.map((x) => x.id)).toEqual(["eu4:a.eu4", "eu4:b.eu4"]);
  expect(state.uploads).toEqual({});
});

it("keeps the snapshot of its date that another file holds", async () => {
  const history = create<CampaignAnalysisState>()((set) => campaignAnalysisState(set));
  const other = descriptor("eu4:other", 14441111);
  history.getState().add([other], {
    elsewhere: { snapshotId: other.id, version: { size: 1, lastModified: 1 } },
  });
  const [entry] = await localSaveRegistry.register("eu4", [
    { kind: "file", file: new File(["a"], "a.eu4") },
  ]);
  const { analyze, remove } = oneForEachDate({ "a.eu4": 14441111 }, other);
  await analyze(history, [entry]);
  expect(remove).not.toHaveBeenCalled();
  const state = history.getState();
  expect(state.snapshots.map((x) => x.id)).toEqual(["eu4:other"]);
  expect(state.failedSources[entry.id]).toBeDefined();
});

it("ends an import when another claim releases the session while files are read", async () => {
  const history = create<CampaignAnalysisState>()((set) => campaignAnalysisState(set));
  const session = new AbortController();
  mocks.importBatch.mockReset().mockResolvedValue(done);
  const [entry] = await localSaveRegistry.register("eu4", [
    {
      kind: "handle",
      name: "a.eu4",
      file: {
        // Another save opens while the file is read.
        getFile: async () => {
          session.abort();
          return new File(["a"], "a.eu4");
        },
      } as unknown as FileSystemFileHandle,
    },
  ]);
  const analyze = campaignAnalyzer({
    history,
    analysis: {
      claim: () => {},
      generation: () => 1,
      signal: () => session.signal,
      append: vi.fn(),
      remove: vi.fn(),
    },
    parser: { refuse: () => null, start: vi.fn(), parse: vi.fn(), peakBytes: () => 0 },
  });
  await analyze([entry], "campaign");
  expect(mocks.importBatch).not.toHaveBeenCalled();
  expect(history.getState().progress).toBeNull();
});

it.each([true, false])(
  "releases the snapshot of an earlier version of a file when asked: %s",
  async (releaseEarlierVersions) => {
    const history = create<CampaignAnalysisState>()((set) => campaignAnalysisState(set));
    const file = new File(["1500"], "autosave.eu4", { lastModified: 2 });
    const [entry] = await localSaveRegistry.register("eu4", [{ kind: "file", file }]);
    // The snapshot of the file when it held an earlier date.
    history.getState().add([descriptor("eu4:1444")], {
      [entry.id]: { snapshotId: "eu4:1444", version: { size: 4, lastModified: 1 } },
    });
    mocks.importBatch
      .mockReset()
      .mockImplementation(async (files: File[], options: ImportOptions<SnapshotDescriptor>) => {
        for (const file of files)
          options.onFileComplete({ status: "accepted", file, descriptor: descriptor("eu4:1500") });
        return done;
      });
    const remove = vi.fn(async () => {});
    await campaignAnalyzer({
      history,
      analysis: {
        claim: () => {},
        generation: () => 1,
        signal: () => new AbortController().signal,
        append: vi.fn(),
        remove,
      },
      parser: { refuse: () => null, start: vi.fn(), parse: vi.fn(), peakBytes: () => 0 },
      releaseEarlierVersions,
    })([entry], "campaign");
    expect(history.getState().sources[entry.id].snapshotId).toBe("eu4:1500");
    // A game that shows every snapshot, such as EU5's map history, keeps it.
    if (!releaseEarlierVersions) {
      expect(remove).not.toHaveBeenCalled();
      expect(history.getState().snapshots).toHaveLength(2);
      return;
    }
    expect(remove).toHaveBeenCalledWith(["eu4:1444"]);
    expect(history.getState().snapshots.map((x) => x.id)).toEqual(["eu4:1500"]);
  },
);

it("keeps a point that this browser keeps when its file moves on", async () => {
  const history = create<CampaignAnalysisState>()((set) => campaignAnalysisState(set));
  const file = new File(["1510"], "autosave.eu4", { lastModified: 2 });
  const [entry] = await localSaveRegistry.register("eu4", [{ kind: "file", file }]);
  // The browser kept 1500 from an earlier visit, and the file held it when it opened.
  history.getState().add([descriptor("eu4:1500")], {
    [entry.id]: { snapshotId: "eu4:1500", version: { size: 4, lastModified: 1 } },
  });
  history.setState((x) => ({
    points: { "eu4:1500": { ...x.points["eu4:1500"], kept: true } },
  }));
  mocks.importBatch
    .mockReset()
    .mockImplementation(async (files: File[], options: ImportOptions<SnapshotDescriptor>) => {
      for (const file of files)
        options.onFileComplete({ status: "accepted", file, descriptor: descriptor("eu4:1510") });
      return done;
    });
  const remove = vi.fn(async () => {});
  await campaignAnalyzer({
    history,
    analysis: {
      claim: () => {},
      generation: () => 1,
      signal: () => new AbortController().signal,
      append: vi.fn(),
      remove,
    },
    parser: { refuse: () => null, start: vi.fn(), parse: vi.fn(), peakBytes: () => 0 },
    releaseEarlierVersions: true,
  })([entry], "campaign");
  expect(remove).not.toHaveBeenCalled();
  expect(history.getState().snapshots.map((x) => x.id)).toEqual(["eu4:1500", "eu4:1510"]);
});
