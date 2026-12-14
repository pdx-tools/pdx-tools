import { expect, it, vi } from "vitest";
import type * as React from "react";

// Read a promise as React's `use` does: its value once settled, else a suspension.
vi.mock("react", async (original) => ({
  ...(await original<typeof React>()),
  use: (promise: Promise<unknown> & { status?: string; value?: unknown }) => {
    if (promise.status === "fulfilled") return promise.value;
    promise.status ??= "pending";
    void promise.then((value) => Object.assign(promise, { status: "fulfilled", value }));
    throw promise;
  },
}));
import { useAnalysisQuery } from "./useAnalysisQuery";

const settle = () => new Promise((resolve) => setTimeout(resolve));

it("keeps each answer for the next renders and asks again only for other snapshots or sessions", async () => {
  const calls: { resolve: (reply: unknown) => void; reject: (error: Error) => void }[] = [];
  const query = vi.fn(() => new Promise((resolve, reject) => calls.push({ resolve, reject })));
  const client = { query } as unknown as Parameters<typeof useAnalysisQuery>[0];
  const read = (ids: string[], generation = 1) => {
    try {
      return useAnalysisQuery(client, {
        campaignId: "campaign",
        generation,
        ids,
        queries: { world: { kind: "worldDevelopment" } },
      });
    } catch {
      return "suspended";
    }
  };
  const ok = (world: number, snapshotIds: string[]) => ({
    generation: 1,
    snapshotIds,
    outcome: { status: "ok", value: { world } },
  });

  expect(read(["a"])).toBe("suspended");
  calls[0].resolve(ok(1, ["a"]));
  await settle();
  const first = { result: { world: 1 }, snapshotIds: ["a"], error: null };
  expect(read(["a"])).toEqual(first);

  // A new save suspends the next render, while a render of the last one still has its answer.
  expect(read(["a", "b"])).toBe("suspended");
  expect(read(["a"])).toEqual(first);
  expect(query).toHaveBeenCalledTimes(2);

  // A failure is the answer, as the figure shows it.
  calls[1].reject(Error("lost"));
  await settle();
  expect(read(["a", "b"])).toEqual({ result: null, snapshotIds: [], error: "Error: lost" });

  // Another session asks again; a reply that a clear made stale is no answer.
  expect(read(["a"], 2)).toBe("suspended");
  calls[2].resolve({ generation: 3, snapshotIds: [], outcome: { status: "stale" } });
  await settle();
  expect(read(["a"], 2)).toEqual({ result: null, snapshotIds: [], error: null });

  // Without snapshots, nothing runs.
  expect(read([])).toEqual({ result: null, snapshotIds: [], error: null });
  expect(query).toHaveBeenCalledTimes(3);
});
