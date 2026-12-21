import { beforeEach, describe, expect, it, vi } from "vitest";
import { analysisAdmission } from "@/features/campaign/analysis/admission";
import type { LocalSaveEntry } from "@/features/campaign/localSaves";
import type { Eu5SnapshotDescriptor as Snapshot } from "./analysisTypes";
import { isAnalysisPaused } from "@/features/campaign/analysis/analysisState";
import { useHistory } from "./store";

const mocks = vi.hoisted(() => ({
  importBatch: vi.fn(),
  getLocalSave: vi.fn(),
  setLocalSaveIdentity: vi.fn(),
}));
vi.mock("@/features/campaign/analysis/importScheduler", () => ({
  importBatch: (files: File[], _parser: unknown, _sink: unknown, options: unknown) =>
    mocks.importBatch(files, options),
}));
// The session of a claim does not end in these tests.
vi.mock("./analysisClient", () => ({
  eu5Analysis: { claim: () => {}, signal: () => new AbortController().signal },
}));
vi.mock("@/features/campaign/localSaves", () => ({
  localSaveRegistry: { get: mocks.getLocalSave, recordIdentity: mocks.setLocalSaveIdentity },
}));
import { analyzeCampaign } from "./analyzeCampaign";

const file = new File(["save"], "observer.eu5", { lastModified: 100 });
const entry = (id: string, save = file): LocalSaveEntry => ({
  id,
  game: "eu5",
  file: save,
  identity: null,
  kept: null,
  problem: null,
  hash: null,
  history: null,
  batch: 1,
});
const observation = (id = "eu5:abc", campaignId = "campaign") =>
  ({
    id,
    campaignId,
    contentHash: "abc",
    gameVersion: "1.0.0",
    date: "1360-01-01",
    dateSort: 13600101,
  }) as Snapshot;
let entries: LocalSaveEntry[];
const done = () => ({
  files: [],
  outcomes: { accepted: 0, duplicate: 0, failed: 0, refused: 0, unprocessed: 0, cancelled: 0 },
  failures: [] as { fileName: string; error: string }[],
  memoryFull: null as string | null,
});
beforeEach(() => {
  vi.resetAllMocks();
  useHistory.setState({
    snapshots: [],
    sources: {},
    failedSources: {},
    issues: [],
    progress: null,
    cancel: null,
    pausedCampaigns: {},
  });
  entries = [entry("first")];
  mocks.getLocalSave.mockImplementation((id) => entries.find((item) => item.id === id));
  mocks.importBatch.mockResolvedValue(done());
});

describe("campaign analysis", () => {
  it("says why the store refused saves and pauses the campaign", async () => {
    mocks.importBatch.mockResolvedValue({
      ...done(),
      outcomes: { ...done().outcomes, refused: 1, unprocessed: 1 },
      memoryFull: "Campaign analysis is full.",
    });
    await analyzeCampaign(entries, "campaign");
    const state = useHistory.getState();
    expect(state.issues).toContain("Campaign analysis is full. 2 saves were not analyzed.");
    expect(isAnalysisPaused(state, "campaign")).toBe(true);
  });

  it("attaches observations to campaign entries without owning navigation state", async () => {
    mocks.importBatch.mockImplementation(async (_files, options) => {
      const snapshot = observation();
      options.onFileComplete({ status: "accepted", file, descriptor: snapshot });
      return done();
    });
    await analyzeCampaign(entries, "campaign");
    expect(useHistory.getState().sources.first).toBe("eu5:abc");
    expect(useHistory.getState().snapshots).toHaveLength(1);
    expect(mocks.setLocalSaveIdentity).toHaveBeenCalledWith(
      "first",
      { playthroughId: "campaign", date: { year: 1360, month: 1, day: 1 } },
      { hash: "abc", history: null },
    );
    expect(useHistory.getState()).not.toHaveProperty("selectedHash");
    expect(useHistory.getState()).not.toHaveProperty("files");
  });

  it("refuses a save of another campaign before the store keeps it, and reports it", async () => {
    let reason: string | null = null;
    mocks.importBatch.mockImplementation(async (_files, options) => {
      reason = options.refuseOutput({ descriptor: observation("other", "different") }, file);
      return { ...done(), failures: [{ fileName: file.name, error: reason }] };
    });
    await analyzeCampaign(entries, "campaign");
    expect(useHistory.getState().snapshots).toEqual([]);
    expect(reason).toContain("another campaign");
    expect(useHistory.getState().issues[0]).toContain("another campaign");
    expect(mocks.setLocalSaveIdentity.mock.calls[0][1].playthroughId).toBe("different");
  });

  it("does not mark a save of another campaign as failed", async () => {
    useHistory.setState({ failedSources: { first: "old failure" } });
    mocks.importBatch.mockImplementation(async (_files, options) => {
      const reason = options.refuseOutput({ descriptor: observation("other", "different") }, file);
      options.onFileComplete({ status: "failed", file, error: reason });
      return { ...done(), failures: [{ fileName: file.name, error: reason }] };
    });
    await analyzeCampaign(entries, "campaign");
    expect(useHistory.getState().failedSources).toEqual({});
  });

  it("reports failed saves without blocking new files and keeps successful observations", async () => {
    const good = new File(["good"], "good.eu5", { lastModified: 101 });
    const bad = new File(["bad"], "bad.eu5", { lastModified: 102 });
    entries = [entry("good", good), entry("bad", bad)];
    useHistory.setState({ pausedCampaigns: { "other-campaign": "stopped" } });
    mocks.importBatch.mockImplementation(async (_files, options) => {
      const snapshot = observation("good-observation");
      options.onFileComplete({ status: "accepted", file: good, descriptor: snapshot });
      return { ...done(), failures: [{ fileName: bad.name, error: "invalid date" }] };
    });

    await analyzeCampaign(entries, "campaign");

    expect(Object.keys(useHistory.getState().pausedCampaigns)).toEqual(["other-campaign"]);
    expect(isAnalysisPaused(useHistory.getState(), "campaign")).toBe(false);
    expect(useHistory.getState().snapshots.map(({ id }) => id)).toEqual(["good-observation"]);
    expect(useHistory.getState().sources.good).toBe("good-observation");
    expect(useHistory.getState().issues).toEqual(["bad.eu5: invalid date"]);

    const added = entry("added", new File(["new save"], "added.eu5"));
    entries.push(added);
    mocks.importBatch.mockResolvedValue(done());
    await analyzeCampaign([added], "campaign");
    expect(mocks.importBatch.mock.calls[1][0]).toEqual([added.file]);
    expect(Object.keys(useHistory.getState().pausedCampaigns)).toEqual(["other-campaign"]);
  });

  it("keeps another campaign paused when a new campaign analysis starts", async () => {
    useHistory.setState({ pausedCampaigns: { "paused-campaign": "stopped" } });

    await analyzeCampaign(entries, "new-campaign");

    expect(Object.keys(useHistory.getState().pausedCampaigns)).toEqual(["paused-campaign"]);
  });

  it("retains individual associations for duplicate byte-identical files", async () => {
    const duplicate = new File(["save"], "copy.eu5", { lastModified: 100 });
    entries = [entry("first"), entry("copy", duplicate)];
    mocks.importBatch.mockImplementation(async (_files, options) => {
      const snapshot = observation();
      options.onFileComplete({ status: "accepted", file, descriptor: snapshot });
      options.onFileComplete({ status: "accepted", file: duplicate, descriptor: snapshot });
      return done();
    });
    await analyzeCampaign(entries, "campaign");
    expect(useHistory.getState().sources.first).toBe("eu5:abc");
    expect(useHistory.getState().sources.copy).toBe("eu5:abc");
    expect(useHistory.getState().snapshots).toHaveLength(1);
  });

  it("preserves observations committed before or during cancellation", async () => {
    mocks.importBatch.mockImplementation(async (_files, options) => {
      const snapshot = observation();
      options.onFileComplete({ status: "accepted", file, descriptor: snapshot });
      useHistory.getState().cancel!();
      expect(Object.keys(useHistory.getState().pausedCampaigns)).toEqual(["campaign"]);
      expect(options.signal.aborted).toBe(true);
      options.onFileComplete({ status: "accepted", file, descriptor: observation("late") });
      return done();
    });
    await analyzeCampaign(entries, "campaign");
    expect(useHistory.getState().snapshots.map((s) => s.id)).toEqual(["eu5:abc", "late"]);
    expect(Object.keys(useHistory.getState().pausedCampaigns)).toEqual(["campaign"]);
    expect(useHistory.getState().progress).toBeNull();
    expect(useHistory.getState().issues).toEqual([]);
  });

  it("resumes the current campaign without resuming another paused campaign", async () => {
    useHistory.setState({ pausedCampaigns: { campaign: "stopped", other: "stopped" } });
    mocks.importBatch.mockResolvedValue(done());
    await analyzeCampaign(entries, "campaign");
    expect(Object.keys(useHistory.getState().pausedCampaigns)).toEqual(["other"]);
  });

  it("rejects concurrent runs before starting another importer", async () => {
    const lease = analysisAdmission().acquireImport();
    try {
      await expect(analyzeCampaign(entries, "campaign")).rejects.toThrow("already running");
      expect(mocks.importBatch).not.toHaveBeenCalled();
      expect(useHistory.getState().progress).toBeNull();
    } finally {
      lease.release();
    }
  });

  it("releases the import lease after the batch, also after a failure", async () => {
    mocks.importBatch.mockRejectedValueOnce(Error("broken"));
    await analyzeCampaign(entries, "campaign");
    analysisAdmission().acquireImport().release();
  });
});

it("identifies active saves by their file reference and clears the UI state on cancellation", async () => {
  const other = new File(["different save"], file.name, { lastModified: 200 });
  entries.push(entry("second", other));
  mocks.importBatch.mockImplementation(async (_files, options) => {
    options.onActiveFiles([file]);
    expect(useHistory.getState().analyzingEntryIds).toEqual(["first"]);
    options.onActiveFiles([file, other]);
    expect(useHistory.getState().analyzingEntryIds).toEqual(["first", "second"]);
    useHistory.getState().cancel!();
    options.onActiveFiles([other]);
    return done();
  });
  await analyzeCampaign(entries, "campaign");
  expect(useHistory.getState().analyzingEntryIds).toEqual([]);
});

it("tracks a parse failure by file identity and clears it on a successful retry", async () => {
  mocks.importBatch.mockImplementation(async (_files, options) => {
    options.onFileComplete({ status: "failed", file, error: "invalid save" });
    return { ...done(), failures: [{ fileName: file.name, error: "invalid save" }] };
  });
  await analyzeCampaign(entries, "campaign");
  expect(useHistory.getState().failedSources.first).toBe("invalid save");
  mocks.importBatch.mockImplementation(async (_files, options) => {
    options.onFileComplete({ status: "accepted", file, descriptor: observation() });
    return done();
  });
  await analyzeCampaign(entries, "campaign");
  expect(useHistory.getState().failedSources).toEqual({});
});
it("does not mark an aborted import as failed", async () => {
  mocks.importBatch.mockImplementation(async () => {
    useHistory.getState().cancel!();
    throw new DOMException("Stopped", "AbortError");
  });
  await analyzeCampaign(entries, "campaign");
  expect(useHistory.getState().failedSources).toEqual({});
});
it("marks only failed files, not refused or cancelled ones", async () => {
  mocks.importBatch.mockImplementation(async (_files, options) => {
    options.onFileComplete({ status: "refused", file });
    options.onFileComplete({ status: "cancelled", file });
    return done();
  });
  await analyzeCampaign(entries, "campaign");
  expect(useHistory.getState().failedSources).toEqual({});
});
