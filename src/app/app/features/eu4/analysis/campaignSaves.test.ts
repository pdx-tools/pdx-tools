import { beforeEach, expect, it, vi } from "vitest";
import type * as LocalSaves from "@/features/campaign/localSaves";
import type { LocalSaveEntry } from "@/features/campaign/localSaves";
import type { CampaignSave } from "@/features/campaign/types";
import type { Eu4SnapshotDescriptor } from "./analysisTypes";

const mocks = vi.hoisted(() => ({ entries: new Map<string, LocalSaveEntry>() }));
vi.mock("@/features/campaign/localSaves", async (importOriginal) => ({
  ...(await importOriginal<typeof LocalSaves>()),
  localSaveRegistry: { get: (id: string) => mocks.entries.get(id) },
}));
import type { CampaignAnalysisState } from "@/features/campaign/analysis/analysisState";
import {
  analysisSaves,
  dueUploads,
  nextUploads,
  pendingEntries,
  uploadOrder,
} from "./campaignSaves";

const entry = (id: string): LocalSaveEntry => ({
  id,
  game: "eu4",
  file: new File(["save"], `${id}.eu4`),
  identity: { playthroughId: null, date: { year: 1444, month: 11, day: 11 } },
  kept: true,
  problem: null,
  hash: null,
  history: null,
  batch: 0,
});
const local = (id: string, membership: CampaignSave["membership"] = "unknown"): CampaignSave => ({
  key: `local:${id}`,
  date: { year: 1444, month: 11, day: id.charCodeAt(0) % 28 },
  name: `${id}.eu4`,
  written: 0,
  isOpen: false,
  source: { kind: "local", entryId: id, uploadedBy: null, kept: null },
  membership,
  problem: null,
});
const snapshot = (id: string) =>
  ({ id, campaignId: "campaign", dateSort: 14441111 }) as Eu4SnapshotDescriptor;
const empty = {
  snapshots: [],
  sources: {},
  failedSources: {},
  analyzingEntryIds: [],
  uploads: {},
  analyzingUploadIds: [],
};
const upload = (id: string): CampaignSave => ({
  ...local(id),
  key: `upload:${id}`,
  source: { kind: "upload", saveId: id, uploaderId: null, userName: "nick", entryId: null },
  membership: "same",
});

beforeEach(() => {
  mocks.entries = new Map(["a", "b", "other"].map((id) => [id, entry(id)]));
});

it("reads the saves of the campaign list and leaves out those of another campaign", () => {
  const saves = [local("a", "same"), local("b"), local("other", "different")];
  expect(pendingEntries(saves, empty).map((x) => x.id)).toEqual(["a", "b"]);
  expect(analysisSaves(saves, empty).map((x) => [x.save.key, x.status])).toEqual([
    ["local:a", "pending"],
    ["local:b", "pending"],
  ]);
});

it("gives each save that was read its snapshot, or its failure", () => {
  const state = {
    ...empty,
    snapshots: [snapshot("eu4:a")],
    sources: { a: "eu4:a" },
    failedSources: { b: "bad save" },
  };
  const saves = [local("a"), local("b")];
  expect(pendingEntries(saves, state).map((x) => x.id)).toEqual(["b"]);
  expect(analysisSaves(saves, state)).toMatchObject([
    { status: "ready", snapshot: { id: "eu4:a" } },
    { status: "failed", snapshot: null },
  ]);
});

it("shows one save for each date: the open one, else the last one that could be read", () => {
  const date = { year: 1444, month: 11, day: 11 };
  const twins = [local("a"), local("b")].map((x) => ({ ...x, date }));
  const shown = (saves: CampaignSave[], failedSources = {}) =>
    analysisSaves(saves, { ...empty, failedSources }).map((x) => [
      x.save.name,
      x.sameDate.map((other) => other.name),
    ]);
  expect(shown(twins)).toEqual([["b.eu4", ["a.eu4"]]]);
  expect(shown(twins, { b: "bad save" })).toEqual([["a.eu4", ["b.eu4"]]]);
  expect(shown([{ ...twins[0], isOpen: true }, twins[1]])).toEqual([["a.eu4", ["b.eu4"]]]);
});

/** The uploads of one save for each year, named by it. */
const yearly = (years: number[], open?: number) =>
  years.map((year) => ({
    ...upload(String(year)),
    date: { year, month: 1, day: 1 },
    isOpen: year === open,
  }));

it("orders uploads from the ends inward, always into the widest gap", () => {
  const order = (saves: CampaignSave[]) =>
    uploadOrder(analysisSaves(saves, empty)).map((x) => x.save.name);
  // 1450 and 1460 are equally far from the ends and each other: the earlier goes first.
  expect(order(yearly([1440, 1450, 1460, 1470, 1500]))).toEqual([
    "1440.eu4",
    "1500.eu4",
    "1470.eu4",
    "1450.eu4",
    "1460.eu4",
  ]);
  expect(order([local("a"), ...yearly([1500])])).toEqual(["1500.eu4"]);
});

const failedDownload = { kind: "failed", reason: "download", error: "offline" } as const;
/** The uploads that are read next, where those of `uploads` are read, failed or asked for again. */
const next = (
  saves: CampaignSave[],
  uploads: CampaignAnalysisState["uploads"],
  budget: number,
): string[] =>
  nextUploads(analysisSaves(saves, { ...empty, uploads }), budget).map((x) => x.saveId);

it("reads the open upload alone, then the rest of the budget, a few at a time", () => {
  const saves = yearly([1440, 1450, 1460, 1470, 1480, 1490, 1500], 1450);
  expect(next(saves, {}, 3)).toEqual(["1450"]);
  const open = { "1450": failedDownload };
  expect(next(saves, open, 3)).toEqual(["1440", "1500"]);
  expect(next(saves, open, 7)).toHaveLength(4);
  const three = { ...open, "1440": failedDownload, "1500": failedDownload };
  expect(next(saves, three, 3)).toEqual([]);
  expect(next(saves, three, 5)).toEqual(["1470", "1460"]);
});

it("starts no downloads for a save that joins the list or a step, only for what is asked again", () => {
  const read = Object.fromEntries(["1440", "1500", "1470"].map((id) => [id, failedDownload]));
  // Two earlier uploads and one fewer change what the first three of the order would be.
  expect(next(yearly([1400, 1420, 1440, 1450, 1470, 1500]), read, 3)).toEqual([]);
  // A step reads the save that it opens, and what failed there is read again after it.
  const stepped = { ...read, "1450": failedDownload };
  expect(next(yearly([1440, 1450, 1460, 1470, 1500], 1460), stepped, 3)).toEqual(["1460"]);
  // A step back leaves the one that it opened to end.
  const reading = { ...empty, uploads: stepped, analyzingUploadIds: ["1460"] };
  const back = analysisSaves(yearly([1440, 1450, 1460, 1470, 1500], 1440), reading);
  expect(dueUploads(back, 3).map((x) => x.save.name)).toEqual(["1460.eu4"]);
  const again = { ...stepped, "1450": { kind: "again" } as const };
  expect(next(yearly([1440, 1450, 1460, 1470, 1500]), again, 3)).toEqual(["1450"]);
});
