import { expect, it, vi } from "vitest";
import { analysisQuery } from "./analysisQuery";
import type { AnalysisWorkerClient } from "./workerClient";

it("asks nothing of the worker for a selection of an ended session", async () => {
  const query = vi.fn();
  const client = { generation: () => 2, query } as unknown as AnalysisWorkerClient<never>;
  const { queryFn } = analysisQuery(client, { campaignId: "c", generation: 1, ids: ["a"] }, {});
  await expect(queryFn!({} as never)).rejects.toMatchObject({ name: "AbortError" });
  expect(query).not.toHaveBeenCalled();
});
