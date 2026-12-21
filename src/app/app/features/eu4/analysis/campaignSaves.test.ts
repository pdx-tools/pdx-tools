import { expect, it } from "vitest";
import type { CampaignAnalysisState } from "@/features/campaign/analysis/analysisState";
import type { CampaignSave } from "@/features/campaign/types";
import type { Eu4SnapshotDescriptor } from "./analysisTypes";
import { analysisSaves, dueUploads, nextUploads, uploadOrder } from "./campaignSaves";

const local = (id: string, membership: CampaignSave["membership"] = "same"): CampaignSave => ({
  key: `local:${id}`,
  date: { year: 1444, month: 11, day: id.charCodeAt(0) % 28 },
  name: `${id}.eu4`,
  written: 0,
  isOpen: false,
  source: { kind: "local", entryId: id, upload: null, sameDate: null, kept: null },
  membership,
  problem: null,
});
const snapshot = (id: string, dateSort = 14441111) =>
  ({ id, campaignId: "campaign", dateSort }) as Eu4SnapshotDescriptor;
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

it("gives each save of the campaign its snapshot, or its failure", () => {
  const state = {
    ...empty,
    snapshots: [snapshot("eu4:a"), snapshot("eu4:c", 14501111)],
    sources: { a: "eu4:a", c: "eu4:c" },
    failedSources: { b: "bad save" },
  };
  // The browser has the content of the upload, so the analysis of that is the upload's.
  const kept = upload("c");
  const saves = [
    local("a"),
    local("b"),
    { ...kept, source: { ...kept.source, entryId: "c" } } as CampaignSave,
    local("other", "different"),
  ];
  const read = analysisSaves(saves, state).map((x) => [x.save.name, x.status, x.snapshot?.id]);
  expect(Object.fromEntries(read.map(([name, ...rest]) => [name, rest]))).toEqual({
    "a.eu4": ["ready", "eu4:a"],
    "b.eu4": ["failed", undefined],
    "c.eu4": ["ready", "eu4:c"],
  });
});

it("shows one save for each date: the open one, else the last one whose figures are ready", () => {
  const date = { year: 1444, month: 11, day: 11 };
  const twins = [local("a"), local("b")].map((x) => ({ ...x, date }));
  const shown = (saves: CampaignSave[], state = {}) =>
    analysisSaves(saves, { ...empty, ...state }).map((x) => [
      x.save.name,
      x.sameDate.map((other) => other.name),
    ]);
  const [a, b] = [[["a.eu4", ["b.eu4"]]], [["b.eu4", ["a.eu4"]]]];
  expect(shown(twins)).toEqual(b);
  expect(shown(twins, { failedSources: { b: "bad save" } })).toEqual(a);
  expect(shown([{ ...twins[0], isOpen: true }, twins[1]])).toEqual(a);
  const snapshots = [snapshot("eu4:a"), snapshot("eu4:b")];
  expect(shown(twins, { snapshots, sources: { a: "eu4:a" } })).toEqual(a);
  expect(shown(twins, { snapshots, sources: { a: "eu4:a", b: "eu4:b" } })).toEqual(b);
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
