import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { SaveExistsError } from "@/lib/saveExistsError";

type Send = (options: { file: File; aar?: string }) => Promise<{ save_id: string }>;
const uploadEu4Save = vi.hoisted(() => vi.fn<Send>());
const invalidate = vi.hoisted(() => vi.fn());
vi.mock("@/services/appApi", () => ({ uploadEu4Save, invalidateSaves: () => invalidate }));
vi.spyOn(console, "error").mockImplementation(() => {});

import { startUploads, stopUploads, useUploads } from "./uploadQueue";

const client = new QueryClient();
const items = ["a", "b", "c"].map((name) => ({ id: name, file: new File([name], name) }));
const sent = () => uploadEu4Save.mock.calls.map(([{ file }]) => file.name);
const leaves = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

beforeEach(() => vi.stubGlobal("window", new EventTarget()));
afterEach(() => {
  uploadEu4Save.mockReset();
  invalidate.mockReset();
});

it("sends one save at a time in order, and refreshes the uploads once at the end", async () => {
  const answers: ((answer: { save_id: string }) => void)[] = [];
  uploadEu4Save.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
  const run = startUploads("c", items, client);
  for (const [i, { file }] of items.entries()) {
    await vi.waitFor(() => expect(answers).toHaveLength(i + 1));
    expect(sent().at(-1)).toBe(file.name);
    expect(useUploads.getState().run).toMatchObject({ uploaded: i, status: "sending" });
    expect(leaves()).toBe(false);
    // A second press does not start another run.
    await startUploads("c", items, client);
    expect(invalidate).not.toHaveBeenCalled();
    answers[i]({ save_id: file.name });
  }
  await run;
  expect(useUploads.getState().run).toMatchObject({
    uploaded: 3,
    status: "ended",
    latest: { saveId: "c", existed: false },
    error: null,
  });
  expect(invalidate).toHaveBeenCalledTimes(1);
  expect(leaves()).toBe(true);
});

it("counts a save that the server has, stops at the first failure and keeps the rest", async () => {
  const failure = new Error("unsupported patch: 1.28");
  uploadEu4Save.mockRejectedValueOnce(new SaveExistsError("old")).mockRejectedValueOnce(failure);
  await startUploads("c", items, client);
  expect(sent()).toEqual(["a", "b"]);
  const { run } = useUploads.getState();
  expect(run).toMatchObject({
    uploaded: 1,
    status: "ended",
    latest: { saveId: "old", existed: true },
    error: failure,
  });
  expect(invalidate).toHaveBeenCalledTimes(1);

  // The rest can be sent again.
  uploadEu4Save.mockResolvedValue({ save_id: "new" });
  await startUploads("c", run!.items.slice(run!.uploaded), client);
  expect(sent()).toEqual(["a", "b", "b", "c"]);
  expect(useUploads.getState().run).toMatchObject({ uploaded: 2, error: null });
});

it("stops after the save that it sends", async () => {
  uploadEu4Save.mockImplementationOnce(async () => {
    stopUploads();
    return { save_id: "a" };
  });
  await startUploads("c", items, client);
  expect(sent()).toEqual(["a"]);
  expect(useUploads.getState().run).toMatchObject({ uploaded: 1, status: "ended", error: null });
  // Stop pressed as the run ends does not leave it running.
  stopUploads();
  expect(useUploads.getState().run?.status).toBe("ended");
});
