import { beforeAll, expect, it, vi } from "vitest";
import { create } from "zustand";
import { localSaveRegistry } from "@/features/campaign/localSaves";
import type { LocalSaveEntry } from "@/features/campaign/localSaves";
import { campaignAnalysisState } from "./analysisState";
import type { AnalysisHistory, CampaignAnalysisState } from "./analysisState";
import type { SnapshotDescriptor } from "./descriptor";
import type { AnalysisSink, ImportOptions } from "./importScheduler";

const mocks = vi.hoisted(() => ({ importBatch: vi.fn() }));
vi.mock("./importScheduler", () => ({
  importBatch: (_files: File[], _parser: unknown, sink: unknown, options: unknown) =>
    mocks.importBatch(options, sink),
}));
import { analysisAdmission } from "./admission";
import { watchedWriteImporter } from "./watchedWrite";

const file = new File([], "autosave.eu4");
let entry: LocalSaveEntry;
beforeAll(async () => {
  [entry] = await localSaveRegistry.register("eu4", [{ kind: "file", file }]);
});
const descriptor = (id: string, dateSort: number) =>
  ({ id, campaignId: "c", dateSort }) as SnapshotDescriptor;
const history = () => create<CampaignAnalysisState>()((set) => campaignAnalysisState(set));
const watched = (state: AnalysisHistory, watch: string, ...ids: string[]) =>
  state.setState((x) => ({
    points: {
      ...x.points,
      ...Object.fromEntries(ids.map((id) => [id, { ...x.points[id], watch }])),
    },
  }));
/** Another local file holds the snapshot. */
const heldByFile = (state: AnalysisHistory, id: string) =>
  state.setState({ sources: { other: { snapshotId: id, version: { size: 1, lastModified: 1 } } } });

/** The game wrote a save of this snapshot, which parses. */
function parses(next: SnapshotDescriptor) {
  mocks.importBatch.mockImplementation(
    async (
      options: ImportOptions<SnapshotDescriptor>,
      sink: AnalysisSink<{ descriptor: SnapshotDescriptor }, SnapshotDescriptor>,
    ) => {
      const refused = options.refuseOutput?.({ descriptor: next }, file);
      if (refused) return { failures: [{ fileName: file.name, error: refused }], memoryFull: null };
      const stored = await sink.append(1, { descriptor: next }, options.lease);
      const status = stored.duplicate ? "duplicate" : "accepted";
      options.onFileComplete({ status, file, descriptor: stored.descriptor });
      return { failures: [], memoryFull: null };
    },
  );
}

function importer(state: AnalysisHistory) {
  const analysis = {
    claim: () => {},
    generation: () => 1,
    signal: () => new AbortController().signal,
    append: vi.fn(async (_generation: number, output: { descriptor: SnapshotDescriptor }) => ({
      descriptor: output.descriptor,
      duplicate: false,
    })),
    remove: vi.fn(async (_ids: string[]) => {}),
  };
  const importWrite = watchedWriteImporter({
    history: state,
    analysis,
    parser: { refuse: () => null, start: vi.fn(), parse: vi.fn(), peakBytes: () => 0 },
  });
  return { importWrite, analysis };
}

it("changes nothing when a write does not parse", async () => {
  const state = history();
  state.getState().add([descriptor("a", 15100101)]);
  const before = state.getState().points;
  mocks.importBatch.mockImplementation(async (options: ImportOptions<SnapshotDescriptor>) => {
    options.onFileComplete({ status: "failed", file, error: "eof" });
    return { failures: [{ fileName: "autosave.eu4", error: "eof" }], memoryFull: null };
  });
  const outcome = await importer(state).importWrite(entry, file, "c", "s", false);
  expect(outcome).toEqual({ kind: "failed", error: "eof" });
  expect(state.getState().points).toBe(before);
});

it("replaces the point of its date, unless another save holds it", async () => {
  parses(descriptor("b", 15100101));
  // A point of this run, a dropped save, and an upload.
  for (const holder of ["run", "dropped", "upload"] as const) {
    const state = history();
    state.getState().add([descriptor("a", 15100101)]);
    if (holder === "run") watched(state, "s", "a");
    if (holder === "dropped") heldByFile(state, "a");
    if (holder === "upload") state.setState({ uploads: { u: { kind: "ready", snapshotId: "a" } } });
    const { importWrite, analysis } = importer(state);
    const outcome = await importWrite(entry, file, "c", "s", false);
    const ids = state.getState().snapshots.map((x) => x.id);
    if (holder !== "run") {
      // The write keeps no figures of its own: the other save's stand for its date.
      expect(outcome).toEqual({ kind: "kept" });
      expect(analysis.append).not.toHaveBeenCalled();
      expect(ids).toEqual(["a"]);
      expect(state.getState().sources[entry.id].snapshotId).toBe("a");
    } else {
      expect(outcome).toEqual({ kind: "kept" });
      expect(analysis.append).toHaveBeenCalledWith(1, expect.anything(), expect.anything(), "a");
      expect(analysis.remove).not.toHaveBeenCalled();
      expect(ids).toEqual(["b"]);
      expect(state.getState().points.b).toEqual({ name: "autosave.eu4", watch: "s" });
    }
  }
});

it("supersedes the later watched points when the game goes back, not the opened file", async () => {
  const setup = () => {
    const state = history();
    // A dropped 1500 save, watched 1510 and 1520 of two runs, and a watched 1530 that a file holds.
    state
      .getState()
      .add([
        descriptor("drop", 15000101),
        descriptor("a", 15100101),
        descriptor("b", 15200101),
        descriptor("c", 15300101),
      ]);
    watched(state, "r", "a");
    watched(state, "s", "b", "c");
    heldByFile(state, "c");
    return state;
  };
  parses(descriptor("d", 15050101));
  const state = setup();
  const { importWrite, analysis } = importer(state);
  await importWrite(entry, file, "c", "s", false);
  expect(analysis.remove).toHaveBeenCalledWith(["a", "b"]);
  expect(state.getState().snapshots.map((x) => x.id)).toEqual(["drop", "d", "c"]);

  // The file as the player opened it, though older, supersedes nothing.
  const opened = setup();
  const start = importer(opened);
  await start.importWrite(entry, file, "c", "s", true);
  expect(start.analysis.remove).not.toHaveBeenCalled();
  expect(opened.getState().points.d.watch).toBe("s");
});

it("stops at another campaign, and waits for another import or after an interrupted one", async () => {
  const state = history();
  const { importWrite } = importer(state);
  parses({ ...descriptor("x", 15100101), campaignId: "other" });
  expect(await importWrite(entry, file, "c", "s", false)).toEqual({ kind: "otherCampaign" });

  const lease = analysisAdmission().acquireImport();
  expect(await importWrite(entry, file, "c", "s", false)).toEqual({ kind: "busy" });
  lease.release();
  // The worker stopped during the read, which says nothing about the file.
  mocks.importBatch.mockResolvedValue({ failures: [], memoryFull: null });
  expect(await importWrite(entry, file, "c", "s", false)).toEqual({ kind: "busy" });
  expect(state.getState().snapshots).toEqual([]);
});
