import { expect, it } from "vitest";
import { eu4Analysis } from "./analysisClient";
import { useEu4History } from "./store";

it("lets a campaign that the memory limit stopped read again once another took the memory", () => {
  const { pauseAnalysis } = useEu4History.getState();
  eu4Analysis.claim("full");
  pauseAnalysis("full", "memory");
  pauseAnalysis("crashed", "failed");
  eu4Analysis.claim("full");
  expect(useEu4History.getState().pausedCampaigns).toHaveProperty("full");
  eu4Analysis.claim("other");
  expect(useEu4History.getState().pausedCampaigns).toEqual({ crashed: "failed" });
});
