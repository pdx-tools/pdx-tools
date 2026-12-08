import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  worker: { eu4Reparse: vi.fn(), eu4GetCountries: vi.fn(async () => []) },
  importWrite: vi.fn(),
}));
vi.mock("./worker/getEu4Worker", () => ({ getEu4Worker: () => mocks.worker }));
vi.mock("./analysis/analyzeCampaign", () => ({
  importEu4Write: (...args: unknown[]) => mocks.importWrite(...args),
}));
vi.mock("./store", () => ({ useEu4Context: () => null }));
vi.mock("@/features/campaign/CampaignProvider", () => ({ useCampaignNavigation: () => null }));
vi.mock("@/features/campaign/analysis/useIsCampaignAnalysisEnabled", () => ({
  useIsCampaignAnalysisEnabled: () => true,
}));
vi.mock("@/features/campaign/analysis/useCampaignStore", () => ({ keepDurable: async () => true }));
vi.mock("@/lib/toast", () => ({ toast: { info: vi.fn() } }));
vi.mock("@/lib/events", () => ({ emitEvent: () => {} }));
vi.mock("@/lib/captureException", () => ({ captureException: () => {} }));
import { localSaveRegistry } from "@/features/campaign/localSaves";
import type { OpenSave } from "@/features/campaign/types";
import { fileVersion } from "@/features/campaign/types";
import { watchedWriteImporter } from "@/features/campaign/analysis/watchedWrite";
import type { Eu4Snapshot, Eu4SnapshotDescriptor } from "./analysis/analysisTypes";
import { useEu4History } from "./analysis/store";
import { readWrite, startWatching, useEu4Watch } from "./campaignWatch";
import type { Eu4Store } from "./store";

const descriptor = (id: string, dateSort: number) =>
  ({ id, campaignId: "c", dateSort }) as Eu4SnapshotDescriptor;
const snapshot = (id: string, dateSort: number) =>
  ({ descriptor: descriptor(id, dateSort), data: new Uint8Array([1]) }) as unknown as Eu4Snapshot;

/** The game's file: what the next read gets, or a failure. */
let file: () => Promise<File>;
const handle = { getFile: () => file() } as unknown as FileSystemFileHandle;
/** The file version that the viewer shows. */
let shown: ReturnType<typeof fileVersion> | null;
const store = {
  getState: () => ({
    save: { fileVersion: shown },
    actions: {
      updateSave: async (x: { fileVersion: typeof shown }) => void (shown = x.fileVersion),
    },
  }),
} as unknown as Eu4Store;

/** Watch the file as the player opened it, and return a poll of it. */
async function watch() {
  const opened = new File(["1500"], "autosave.eu4", { lastModified: 1 });
  const [entry] = await localSaveRegistry.register("eu4", [
    { kind: "handle", name: "autosave.eu4", file: handle },
  ]);
  shown = fileVersion(opened);
  const open = {
    playthroughId: "c",
    source: { kind: "local", entryId: entry.id, ref: entry.ref, fileVersion: shown },
  } as unknown as OpenSave;
  startWatching(open, true);
  const context = { store, open, opening: null, keepFigures: true };
  return { entry, poll: () => readWrite(() => context) };
}

/** The game wrote the file again, at this time. */
const writes = (lastModified: number) => {
  file = async () => new File([String(lastModified)], "autosave.eu4", { lastModified });
};

beforeEach(() => {
  useEu4History.getState().removeSnapshots();
  useEu4History.setState({ pausedCampaigns: {} });
  mocks.worker.eu4Reparse.mockReset();
  mocks.importWrite.mockReset();
});

it("keeps a write from the viewer's parse, without parsing it again", async () => {
  const analysis = {
    claim: () => {},
    generation: () => 1,
    signal: () => new AbortController().signal,
    append: vi.fn(async (_generation: number, output: Eu4Snapshot) => ({
      descriptor: output.descriptor,
      duplicate: false,
    })),
    remove: vi.fn(async (_ids: string[]) => {}),
  };
  const parse = vi.fn();
  mocks.importWrite.mockImplementation(
    watchedWriteImporter({
      history: useEu4History,
      analysis,
      parser: { refuse: () => null, start: parse, parse, peakBytes: () => 0 },
    }),
  );
  const { poll } = await watch();

  writes(2);
  const parsed = snapshot("d", 15050101);
  mocks.worker.eu4Reparse.mockResolvedValue({ kind: "updated", fileVersion: {}, snapshot: parsed });
  await poll();
  expect(mocks.worker.eu4Reparse).toHaveBeenCalledOnce();
  expect(analysis.append).toHaveBeenCalledWith(1, parsed, expect.anything());
  expect(parse).not.toHaveBeenCalled();
  const state = useEu4History.getState();
  expect(state.snapshots.map((x) => x.id)).toEqual(["d"]);
  expect(state.points.d.watch).toBe(useEu4Watch.getState().watching?.watch);
});

it("keeps the viewer's parse while another import runs, and tries again with it", async () => {
  const { poll } = await watch();
  writes(2);
  const parsed = snapshot("d", 15050101);
  mocks.worker.eu4Reparse.mockResolvedValue({
    kind: "updated",
    fileVersion: { size: 1, lastModified: 2 },
    snapshot: parsed,
  });
  mocks.importWrite.mockResolvedValueOnce({ kind: "busy" }).mockResolvedValueOnce({ kind: "kept" });
  await poll();
  await poll();
  expect(mocks.worker.eu4Reparse).toHaveBeenCalledOnce();
  expect(mocks.importWrite).toHaveBeenCalledTimes(2);
  expect(mocks.importWrite.mock.calls[1][5]).toBe(parsed);
});

it("asks the viewer's parse for no figures while the campaign is paused", async () => {
  const { poll } = await watch();
  useEu4History.getState().pauseAnalysis("c");
  writes(2);
  mocks.worker.eu4Reparse.mockResolvedValue({
    kind: "updated",
    fileVersion: { size: 1, lastModified: 2 },
    snapshot: null,
  });
  await poll();
  expect(mocks.worker.eu4Reparse).toHaveBeenCalledWith(handle, expect.any(File), "c", false);
  expect(mocks.importWrite).not.toHaveBeenCalled();
});

it("stops watching when the file holds another campaign", async () => {
  const { poll } = await watch();
  writes(2);
  mocks.worker.eu4Reparse.mockResolvedValue({ kind: "otherCampaign" });
  await poll();
  expect(useEu4Watch.getState().watching).toBeNull();
  expect(mocks.importWrite).not.toHaveBeenCalled();
});

it("waits for a file that can't be read or is being written, and reads its next write", async () => {
  const { entry } = await watch();
  const poll = () =>
    readWrite(() => ({
      store,
      open: {
        playthroughId: "c",
        source: { kind: "local", entryId: entry.id, ref: entry.ref, fileVersion: shown },
      } as unknown as OpenSave,
      opening: null,
      keepFigures: true,
    }));
  const watching = () => useEu4Watch.getState().watching!;

  file = () => Promise.reject(new DOMException("gone", "NotFoundError"));
  await poll();
  expect(watching().unreadable).toBe(true);

  // The game writes the file: the view and analysis fail on it, and are not asked again.
  writes(2);
  mocks.worker.eu4Reparse.mockRejectedValue(Error("eof"));
  mocks.importWrite.mockResolvedValue({ kind: "failed", error: "eof" });
  await poll();
  await poll();
  expect(watching()).toMatchObject({ unreadable: false, writing: true });
  expect(mocks.worker.eu4Reparse).toHaveBeenCalledOnce();
  expect(mocks.importWrite).toHaveBeenCalledOnce();

  // Its next write reads.
  writes(3);
  mocks.worker.eu4Reparse.mockResolvedValue({
    kind: "updated",
    fileVersion: { size: 1, lastModified: 3 },
    snapshot: null,
  });
  mocks.importWrite.mockResolvedValue({ kind: "kept" });
  await poll();
  expect(watching().writing).toBe(false);
  expect(mocks.importWrite).toHaveBeenCalledTimes(2);
});
