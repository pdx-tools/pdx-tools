import { beforeEach, expect, it, vi } from "vitest";
import type { LocalSaveEntry } from "@/features/campaign/localSaves";
import type { CampaignSave } from "@/features/campaign/types";
import type { Eu4SnapshotDescriptor } from "./analysisTypes";

const mocks = vi.hoisted(() => ({ entries: new Map<string, LocalSaveEntry>() }));
vi.mock("@/features/campaign/localSaves", () => ({
  localSaveRegistry: { get: (id: string) => mocks.entries.get(id) },
}));
import type { CampaignAnalysisState } from "@/features/campaign/analysis/analysisState";
import {
  analysisSaves,
  campaignPoints,
  dueUploads,
  nextUploads,
  pendingEntries,
  uploadOrder,
  withLastWrite,
} from "./campaignSaves";

const entry = (id: string, lastModified = 1): LocalSaveEntry => ({
  id,
  game: "eu4",
  name: `${id}.eu4`,
  identity: null,
  version: { size: 4, lastModified },
  problem: null,
  batch: 0,
  ref: { kind: "file", file: new File(["save"], `${id}.eu4`, { lastModified }) },
});
const local = (id: string, membership: CampaignSave["membership"] = "unknown"): CampaignSave => ({
  key: `local:${id}`,
  date: { year: 1444, month: 11, day: 11 },
  name: `${id}.eu4`,
  isOpen: false,
  source: { kind: "local", entryId: id, uploadedBy: null },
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
  points: {},
};
const upload = (id: string): CampaignSave => ({
  ...local(id),
  key: `upload:${id}`,
  source: { kind: "upload", saveId: id, uploaderId: null, userName: "nick" },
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

it("binds a snapshot only to the file version that analysis read", () => {
  const state = {
    ...empty,
    snapshots: [snapshot("eu4:a")],
    sources: { a: { snapshotId: "eu4:a", version: { size: 4, lastModified: 1 } } },
    failedSources: { b: { version: { size: 4, lastModified: 1 }, error: "bad save" } },
  };
  const saves = [local("a"), local("b")];
  expect(pendingEntries(saves, state).map((x) => x.id)).toEqual(["b"]);
  expect(analysisSaves(saves, state)).toMatchObject([
    { status: "ready", snapshot: { id: "eu4:a" } },
    { status: "failed", snapshot: null },
  ]);

  // A changed file drops its dot and waits for analysis again.
  mocks.entries.set("a", entry("a", 2));
  expect(analysisSaves(saves, state)[0]).toMatchObject({
    status: "pending",
    snapshot: null,
  });
  expect(pendingEntries(saves, state).map((x) => x.id)).toEqual(["a", "b"]);
});

it("shows the watched file's last write until the next one is drawn, and for good when that fails", () => {
  const old = snapshot("old");
  const state = {
    ...empty,
    snapshots: [old],
    sources: { a: { snapshotId: "old", version: { size: 4, lastModified: 1 } } },
  };
  // The game wrote the file again, at a later date.
  mocks.entries.set("a", entry("a", 2));
  const saves = [{ ...local("a", "same"), isOpen: true, date: { year: 1500, month: 1, day: 1 } }];
  const lastWrite = { save: { key: "local:a" }, date: { year: 1444 }, snapshot: old };
  // Still unread, so a paused campaign counts it.
  expect(analysisSaves(saves, state, "a")).toMatchObject([{ ...lastWrite, status: "pending" }]);
  const failedSources = { a: { version: { size: 4, lastModified: 2 }, error: "cut off" } };
  expect(analysisSaves(saves, { ...state, failedSources }, "a")).toMatchObject([
    { ...lastWrite, status: "ready" },
  ]);

  // Read, but not drawn: the last write is a save with figures only by now.
  const next = { ...snapshot("next"), dateSort: 15000101 };
  const points = { old: { name: "a.eu4", watch: "w" }, next: { name: "a.eu4", watch: "w" } };
  const after = {
    ...state,
    points,
    snapshots: [old, next],
    sources: { a: { snapshotId: "next", version: { size: 4, lastModified: 2 } } },
  };
  const read = analysisSaves(campaignPoints(saves, after, "campaign"), after, "a");
  expect(read.map((x) => x.save.key)).toEqual(["figures:old", "local:a"]);
  expect(withLastWrite(read, read[1], old)).toMatchObject([lastWrite]);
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

it("names why each point that no file or listed upload holds has figures only", () => {
  const state = {
    ...empty,
    snapshots: ["drop", "watched", "upload", "open"].map(snapshot),
    sources: { a: { snapshotId: "open", version: { size: 4, lastModified: 1 } } },
    uploads: { gone: { kind: "ready" as const, snapshotId: "upload" } },
    points: {
      drop: { name: "drop.eu4", watch: null },
      watched: { name: "autosave.eu4", watch: "s" },
      upload: { name: "", watch: null },
      open: { name: "a.eu4", watch: null },
    },
  };
  const figures = campaignPoints([], state, "campaign").map((x) =>
    x.source.kind === "figures" ? [x.source.snapshotId, x.name, x.source.reason] : [],
  );
  expect(figures).toEqual([
    ["drop", "drop.eu4", "notOpen"],
    ["watched", "autosave.eu4", "writtenOver"],
    // The upload is no longer listed.
    ["upload", "Upload", "notOpen"],
  ]);
});
