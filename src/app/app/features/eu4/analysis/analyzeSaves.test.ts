import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  analyze: vi.fn(),
  state: { pausedCampaigns: {} as Record<string, string> },
}));
vi.mock("./analyzeCampaign", () => ({ analyzeEu4Campaign: mocks.analyze }));
vi.mock("./store", () => ({ useEu4History: { getState: () => mocks.state } }));
import { IMPORT_BUSY_ERROR, analysisAdmission } from "@/features/campaign/analysis/admission";
import { readEu4Uploads } from "./analyzeSaves";

const a = { saveId: "a", name: "a.eu4" };
const b = { saveId: "b", name: "b.eu4" };

beforeEach(() => {
  mocks.analyze.mockReset().mockResolvedValue(undefined);
  mocks.state.pausedCampaigns = {};
});

it("reads batch after batch, and again the one that another import was faster than", async () => {
  mocks.analyze.mockRejectedValueOnce(Object.assign(Error("busy"), { name: IMPORT_BUSY_ERROR }));
  const batches = [[a], [a], [b], []];
  await readEu4Uploads("campaign", () => batches.shift()!, new AbortController().signal);
  expect(mocks.analyze.mock.calls).toEqual([
    [[], "campaign", [a]],
    [[], "campaign", [a]],
    [[], "campaign", [b]],
  ]);
});

it("chooses the uploads once another import ends, unless reading ended or paused meanwhile", async () => {
  /** Ask to read during another import, run `during`, then end that import. */
  const readAfterImport = async (during: (reading: AbortController) => void) => {
    const lease = analysisAdmission().acquireImport();
    const reading = new AbortController();
    const next = vi.fn(() => []);
    const done = readEu4Uploads("campaign", next, reading.signal);
    during(reading);
    expect(next).not.toHaveBeenCalled();
    lease.release();
    await done;
    return next.mock.calls.length;
  };
  expect(await readAfterImport(() => {})).toBe(1);
  expect(await readAfterImport((reading) => reading.abort())).toBe(0);
  expect(await readAfterImport(() => (mocks.state.pausedCampaigns = { campaign: "stopped" }))).toBe(
    0,
  );
});

it("lets another that waited for the same import go first", async () => {
  const lease = analysisAdmission().acquireImport();
  const order: string[] = [];
  const next = () => (order.push("uploads"), []);
  const done = readEu4Uploads("campaign", next, new AbortController().signal);
  void analysisAdmission()
    .idle()
    .then(() => order.push("write"));
  lease.release();
  await done;
  expect(order).toEqual(["write", "uploads"]);
});
