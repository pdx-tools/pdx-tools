import { expect, it, vi } from "vitest";
import { create } from "zustand";
import type { SnapshotDescriptor } from "./descriptor";
import type { AnalysisSink, FileCompletion, ImportOptions } from "./importScheduler";

const mocks = vi.hoisted(() => ({ importBatch: vi.fn() }));
vi.mock("./importScheduler", () => ({
  importBatch: (files: File[], _parser: unknown, sink: unknown, options: unknown) =>
    mocks.importBatch(files, options, sink),
}));
import { analysisSessionHandlers, campaignAnalysisState } from "./analysisState";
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

it("keeps each upload's failure with it, and a local save's notice through the uploads", async () => {
  const history = create<CampaignAnalysisState>()((set) => campaignAnalysisState(set));
  const download = vi.fn(async ({ saveId, name }: { saveId: string; name: string }) => {
    if (saveId === "lost") throw Error("offline");
    return new File([saveId], name);
  });
  const parsed: string[] = [];
  mocks.importBatch.mockImplementation(
    async (files: File[], options: ImportOptions<SnapshotDescriptor>) => {
      parsed.push(...files.map((file) => file.name));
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
    },
    parser: { refuse: () => null, start: vi.fn(), parse: vi.fn(), peakBytes: () => 0 },
    download,
  });
  history.setState({ issues: ["other.eu4: belongs to another campaign"] });
  const names = ["a", "lost", "broken"];
  await analyze(
    [],
    "campaign",
    names.map((saveId) => ({ saveId, name: `${saveId}.eu4` })),
  );

  // A failed download does not reach the parser.
  expect(parsed).toEqual(["a.eu4", "broken.eu4"]);
  const { uploads, issues, progress, analyzingUploadIds } = history.getState();
  expect(uploads).toEqual({
    a: { kind: "ready", snapshotId: "eu4:a.eu4" },
    lost: { kind: "failed", reason: "download", error: "Error: offline" },
    broken: { kind: "failed", reason: "read", error: "bad save" },
  });
  expect(issues).toEqual(["other.eu4: belongs to another campaign"]);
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

it("pauses the campaign when the import of its uploads throws, so they are not read again", async () => {
  const history = create<CampaignAnalysisState>()((set) => campaignAnalysisState(set));
  mocks.importBatch.mockReset().mockRejectedValue(Error("worker"));
  await campaignAnalyzer({
    history,
    analysis: {
      claim: () => {},
      generation: () => 1,
      signal: () => new AbortController().signal,
      append: vi.fn(),
    },
    parser: { refuse: () => null, start: vi.fn(), parse: vi.fn(), peakBytes: () => 0 },
    download: async () => new File([""], "a.eu4"),
  })([], "campaign", [{ saveId: "a", name: "a.eu4" }]);
  expect(history.getState().pausedCampaigns).toEqual({ campaign: "failed" });
});

it("pauses for memory, unless the session ended and took the memory with it", async () => {
  const pausedAfter = async (end: (history: AnalysisHistory, session: AbortController) => void) => {
    const history = create<CampaignAnalysisState>()((set) => campaignAnalysisState(set));
    const session = new AbortController();
    mocks.importBatch.mockReset().mockImplementation(async () => {
      end(history, session);
      return { ...done, memoryFull: "Campaign analysis is full." };
    });
    await campaignAnalyzer({
      history,
      analysis: {
        claim: () => {},
        generation: () => 1,
        signal: () => session.signal,
        append: vi.fn(),
      },
      parser: { refuse: () => null, start: vi.fn(), parse: vi.fn(), peakBytes: () => 0 },
      download: async () => new File([""], "a.eu4"),
    })([], "campaign", [{ saveId: "a", name: "a.eu4" }]);
    return history.getState().pausedCampaigns;
  };
  expect(await pausedAfter(() => {})).toEqual({ campaign: "memory" });
  expect(await pausedAfter((_history, session) => session.abort())).toEqual({});
  const crash = (history: AnalysisHistory, session: AbortController) => {
    session.abort();
    analysisSessionHandlers(history).onFailure(Error("worker"), "campaign");
  };
  expect(await pausedAfter(crash)).toEqual({ campaign: "failed" });
});

it("blames no upload for a download that another claim of the session ended", async () => {
  const history = create<CampaignAnalysisState>()((set) => campaignAnalysisState(set));
  const session = new AbortController();
  mocks.importBatch.mockReset().mockResolvedValue(done);
  await campaignAnalyzer({
    history,
    analysis: {
      claim: () => {},
      generation: () => 1,
      signal: () => session.signal,
      append: vi.fn(),
    },
    parser: { refuse: () => null, start: vi.fn(), parse: vi.fn(), peakBytes: () => 0 },
    download: async () => {
      session.abort();
      throw Error("aborted");
    },
  })([], "campaign", [{ saveId: "b", name: "b.eu4" }]);
  expect(history.getState().uploads).toEqual({});
  expect(mocks.importBatch).not.toHaveBeenCalled();
});

/**
 * An analysis that keeps one snapshot for each date and refuses another of
 * a date unless it replaces that one, as the store does. Each file parses
 * to its snapshot of `dates`, and a full store refuses every append.
 */
function oneForEachDate(
  dates: Record<string, number>,
  held: SnapshotDescriptor[],
  { full = false } = {},
) {
  const stored = new Map(held.map((x) => [x.dateSort, x.id]));
  const replaced: string[] = [];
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
    append: async (
      _generation: number,
      { descriptor }: { descriptor: SnapshotDescriptor },
      _lease: unknown,
      replaces?: string,
    ) => {
      if (full) throw Error("Campaign analysis is full");
      const holder = stored.get(descriptor.dateSort);
      if (holder && holder !== replaces) throw Error("Another save holds the date");
      if (holder) replaced.push(holder);
      stored.set(descriptor.dateSort, descriptor.id);
      return { descriptor, duplicate: false };
    },
  };
  const analyze = (history: AnalysisHistory, entries: LocalSaveEntry[]) =>
    campaignAnalyzer({
      history,
      analysis,
      parser: { refuse: () => null, start: vi.fn(), parse: vi.fn(), peakBytes: () => 0 },
      replaceSameDate: true,
    })(entries, "campaign");
  return { analyze, replaced };
}

it("replaces the snapshot of its date that no file holds, such as a watched point's or an upload's", async () => {
  const history = create<CampaignAnalysisState>()((set) => campaignAnalysisState(set));
  // A write that the game wrote over, and an upload that the campaign list no longer shows.
  const kept = descriptor("eu4:kept", 14441111);
  const upload = descriptor("eu4:upload", 14451111);
  history.getState().add([kept, upload], {}, { up: upload.id });
  history.setState((x) => ({
    points: { ...x.points, [kept.id]: { name: "autosave.eu4", watch: "run" } },
  }));
  const entries = await localSaveRegistry.register("eu4", [
    { kind: "file", file: new File(["a"], "a.eu4") },
    { kind: "file", file: new File(["b"], "b.eu4") },
  ]);
  const { analyze, replaced } = oneForEachDate({ "a.eu4": 14441111, "b.eu4": 14451111 }, [
    kept,
    upload,
  ]);
  await analyze(history, entries);
  expect(replaced).toEqual(["eu4:kept", "eu4:upload"]);
  const state = history.getState();
  expect(state.snapshots.map((x) => x.id)).toEqual(["eu4:a.eu4", "eu4:b.eu4"]);
  expect(state.uploads).toEqual({});
});

it("keeps the snapshot of its date when the store refuses the new one", async () => {
  const history = create<CampaignAnalysisState>()((set) => campaignAnalysisState(set));
  const kept = descriptor("eu4:kept", 14441111);
  history.getState().add([kept]);
  const entries = await localSaveRegistry.register("eu4", [
    { kind: "file", file: new File(["a"], "a.eu4") },
  ]);
  const { analyze } = oneForEachDate({ "a.eu4": 14441111 }, [kept], { full: true });
  await analyze(history, entries);
  expect(history.getState().snapshots.map((x) => x.id)).toEqual(["eu4:kept"]);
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
  const { analyze, replaced } = oneForEachDate({ "a.eu4": 14441111 }, [other]);
  await analyze(history, [entry]);
  expect(replaced).toEqual([]);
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
    },
    parser: { refuse: () => null, start: vi.fn(), parse: vi.fn(), peakBytes: () => 0 },
  });
  await analyze([entry], "campaign");
  expect(mocks.importBatch).not.toHaveBeenCalled();
  expect(history.getState().progress).toBeNull();
});

it("keeps the notices of a campaign out of the next one", async () => {
  const history = create<CampaignAnalysisState>()((set) => campaignAnalysisState(set));
  const session = new AbortController();
  mocks.importBatch.mockReset().mockImplementation(async () => {
    // Another save opens after one of these failed.
    session.abort();
    analysisSessionHandlers(history).onRelease?.();
    return { ...done, failures: [{ fileName: "a.eu4", error: "bad save" }] };
  });
  const [entry] = await localSaveRegistry.register("eu4", [
    { kind: "file", file: new File(["a"], "a.eu4") },
  ]);
  await campaignAnalyzer({
    history,
    analysis: {
      claim: () => {},
      generation: () => 1,
      signal: () => session.signal,
      append: vi.fn(),
    },
    parser: { refuse: () => null, start: vi.fn(), parse: vi.fn(), peakBytes: () => 0 },
  })([entry], "campaign");
  expect(mocks.importBatch).toHaveBeenCalledOnce();
  expect(history.getState().issues).toEqual([]);
});
