import { expect, it, vi } from "vitest";
import type { LocalSaveEntry } from "@/features/campaign/localSaves";
vi.mock("../store", () => ({ useEu5PlaythroughId: vi.fn() }));
vi.mock("@/features/account", () => ({ useIsDeveloper: () => false }));
vi.mock("./analyzeCampaign", () => ({ analyzeCampaign: vi.fn() }));
import { pendingCampaignAnalysis } from "./CampaignAnalysis";
const entry = (id: string): LocalSaveEntry => ({
  id,
  game: "eu5",
  file: new File(["save"], `${id}.eu5`),
  identity: null,
  kept: null,
  problem: null,
  hash: null,
  history: null,
  batch: 0,
});
it("does not mix games or known campaigns", () => {
  const a = entry("one");
  expect(
    pendingCampaignAnalysis(
      [
        a,
        { ...a, game: "eu4" },
        {
          ...a,
          identity: {
            playthroughId: "other" as never,
            date: { year: 1360, month: 1, day: 1 },
          },
        },
      ],
      "campaign",
    ),
  ).toEqual([a]);
});
it("enables analysis per campaign and resumes only the requested campaign", async () => {
  const { useHistory } = await import("./store");
  useHistory.setState({
    analysisEnabledCampaigns: [],
    pausedCampaigns: { one: "stopped", two: "stopped" },
  });
  expect(useHistory.getState().analysisEnabledCampaigns).toEqual([]);
  useHistory.getState().enableAnalysis("one");
  useHistory.getState().enableAnalysis("one");
  expect(useHistory.getState().analysisEnabledCampaigns).toEqual(["one"]);
  expect(Object.keys(useHistory.getState().pausedCampaigns)).toEqual(["two"]);
  useHistory.setState({ analysisEnabledCampaigns: [], pausedCampaigns: {} });
});

it("keeps saves analyzed across UI remounts", async () => {
  const { useHistory } = await import("./store");
  const a = entry("finished");
  useHistory.setState({
    sources: { finished: "done" },
    snapshots: [{ id: "done", campaignId: "campaign" } as never],
  });
  const b = entry("new");
  expect(pendingCampaignAnalysis([a, b], "campaign")).toEqual([b]);
  useHistory.setState({ sources: {}, snapshots: [] });
});
