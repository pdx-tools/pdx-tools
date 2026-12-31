import { describe, expect, it } from "vitest";
import { userId } from "@/lib/auth";
import { campaignKeyFor } from "./campaignKey";
import { mergeCampaign } from "./campaignSaves";
import type { CampaignUpload } from "./campaignSaves";
import type { LocalSaveEntry } from "./localSaves";
import { toPlaythroughId } from "./types";
import type { PlaythroughId, OpenSave } from "./types";

const CAMPAIGN = "camp" as PlaythroughId;

const upload = (id: string, date: string, user = "Alice"): CampaignUpload => ({
  game: "eu5",
  id,
  date,
  filename: `${id}.eu5`,
  user_id: userId("u1"),
  user_name: user,
});

const entry = (
  id: string,
  date: string | null,
  {
    playthroughId = CAMPAIGN,
    batch = 1,
  }: { playthroughId?: PlaythroughId | null; batch?: number } = {},
): LocalSaveEntry => {
  const [year, month, day] = (date ?? "1-1-1").split("-").map(Number);
  return {
    id,
    game: "eu5",
    ref: { kind: "file", file: new File([], `${id}.eu5`) },
    name: `${id}.eu5`,
    identity: date === null ? null : { playthroughId, date: { year, month, day } },
    version: null,
    problem: null,
    batch,
  };
};

const openUpload = (saveId: string, date: string): OpenSave => {
  const [year, month, day] = date.split("-").map(Number);
  return {
    game: "eu5",
    playthroughId: CAMPAIGN,
    multiplayer: false,
    date: { year, month, day },
    name: `${saveId}.eu5`,
    source: { kind: "upload", saveId, uploaderId: "u1" },
  };
};

const openLocal = (date: string): OpenSave => ({
  ...openUpload("", date),
  source: {
    kind: "local",
    entryId: null,
    fileVersion: null,
    ref: { kind: "file", file: new File([], "local.eu5") },
  },
});

describe("mergeCampaign", () => {
  it("names the saves that share a date with a save of the list", () => {
    const { saves, leftOut } = mergeCampaign({
      open: openUpload("c", "1450-01-01"),
      uploads: [upload("c", "1450-01-01"), upload("b", "1400-01-01"), upload("old", "1400-01-01")],
      entries: [
        entry("auto", "1400-01-01"),
        entry("manual", "1400-01-01"),
        entry("x", "1500-01-01"),
      ],
      openEntry: undefined,
    });
    expect(saves.map((x) => x.key)).toEqual(["local:manual", "upload:c", "local:x"]);
    // An upload beside a local file of its date is not named.
    expect(leftOut.map((x) => [x.save.key, x.shown.key])).toEqual([["local:auto", "local:manual"]]);
  });

  it("orders saves by date and marks the open upload", () => {
    const { saves } = mergeCampaign({
      open: openUpload("b", "1400-01-01"),
      uploads: [upload("c", "1450-01-01"), upload("b", "1400-01-01"), upload("a", "1350-06-02")],
      entries: [],
      openEntry: undefined,
    });
    expect(saves.map((x) => x.key)).toEqual(["upload:a", "upload:b", "upload:c"]);
    expect(saves.map((x) => x.isOpen)).toEqual([false, true, false]);
  });

  it("keeps a local file over an upload of the same date", () => {
    const { saves } = mergeCampaign({
      open: openUpload("a", "1350-06-02"),
      uploads: [upload("b", "1400-01-01", "Bob"), upload("a", "1350-06-02")],
      entries: [entry("l1", "1400-01-01")],
      openEntry: undefined,
    });
    expect(saves.map((x) => x.key)).toEqual(["upload:a", "local:l1"]);
    expect(saves[1].source).toEqual({ kind: "local", entryId: "l1", uploadedBy: "Bob" });
  });

  it("keeps the uploader name when a local file replaces another at the same date", () => {
    const { saves } = mergeCampaign({
      open: openUpload("a", "1350-06-02"),
      uploads: [upload("b", "1400-01-01", "Bob"), upload("a", "1350-06-02")],
      entries: [entry("l1", "1400-01-01"), entry("l2", "1400-01-01")],
      openEntry: undefined,
    });
    expect(saves.map((x) => x.key)).toEqual(["upload:a", "local:l2"]);
    expect(saves[1].source).toEqual({ kind: "local", entryId: "l2", uploadedBy: "Bob" });
  });

  it("keeps an upload over a local file that cannot open", () => {
    const { saves } = mergeCampaign({
      open: openUpload("a", "1350-06-02"),
      uploads: [upload("b", "1400-01-01", "Bob"), upload("a", "1350-06-02")],
      entries: [{ ...entry("l1", "1400-01-01"), problem: { kind: "missing" } }],
      openEntry: undefined,
    });
    expect(saves.map((x) => x.key)).toEqual(["upload:a", "upload:b"]);
  });

  it("keeps the open upload over a local file of the same date", () => {
    const { saves } = mergeCampaign({
      open: openUpload("a", "1350-06-02"),
      uploads: [upload("a", "1350-06-02")],
      entries: [entry("l1", "1350-06-02")],
      openEntry: undefined,
    });
    expect(saves.map((x) => x.key)).toEqual(["upload:a"]);
  });

  it("shows a file of another campaign from the drop of the open save, with a warning", () => {
    const local = entry("open", "1400-01-01");
    const { saves } = mergeCampaign({
      open: openLocal("1400-01-01"),
      uploads: [],
      entries: [local, entry("other", "1410-01-01", { playthroughId: "else" as PlaythroughId })],
      openEntry: local,
    });
    expect(saves.map((x) => [x.key, x.membership])).toEqual([
      ["local:open", "same"],
      ["local:other", "different"],
    ]);
  });

  it("leaves out files not read yet and files of another drop that are not of the campaign", () => {
    const local = entry("open", "1400-01-01");
    const { saves } = mergeCampaign({
      open: openLocal("1400-01-01"),
      uploads: [],
      entries: [
        local,
        entry("other", "1410-01-01", { playthroughId: "else" as PlaythroughId, batch: 2 }),
        entry("unknown", "1420-01-01", { playthroughId: null, batch: 2 }),
        entry("pending", null),
      ],
      openEntry: local,
    });
    expect(saves.map((x) => x.key)).toEqual(["local:open"]);
  });

  it("shows a drop that has a file of the campaign, also when the open save is an upload", () => {
    const { saves } = mergeCampaign({
      open: openUpload("a", "1350-06-02"),
      uploads: [upload("a", "1350-06-02")],
      entries: [
        entry("same", "1400-01-01", { batch: 2 }),
        entry("unknown", "1410-01-01", { playthroughId: null, batch: 2 }),
        entry("elsewhere", "1420-01-01", { playthroughId: null, batch: 3 }),
      ],
      openEntry: undefined,
    });
    expect(saves.map((x) => [x.key, x.membership])).toEqual([
      ["upload:a", "same"],
      ["local:same", "same"],
      ["local:unknown", "unknown"],
    ]);
  });

  it("does not let a file of another campaign hide a save of the campaign", () => {
    const local = entry("open", "1400-01-01");
    const { saves } = mergeCampaign({
      open: openLocal("1400-01-01"),
      uploads: [upload("b", "1410-01-01")],
      entries: [local, entry("other", "1410-01-01", { playthroughId: "else" as PlaythroughId })],
      openEntry: local,
    });
    expect(saves.map((x) => x.key)).toEqual(["local:open", "upload:b"]);
  });

  it("lets a kept copy fill only a date that no other save of the campaign opens", () => {
    const kept = (...args: Parameters<typeof entry>): LocalSaveEntry => ({
      ...entry(...args),
      batch: 0,
      kept: true,
    });
    const { saves, leftOut } = mergeCampaign({
      open: openUpload("open", "1350-01-01"),
      uploads: [upload("open", "1350-01-01"), upload("upload", "1410-01-01")],
      entries: [
        // First, so that the order of the entries does not decide.
        kept("copy-open", "1350-01-01"),
        kept("copy-file", "1400-01-01"),
        kept("copy-upload", "1410-01-01"),
        kept("copy-missing", "1420-01-01"),
        kept("copy-alone", "1430-01-01"),
        kept("copy-beside-other", "1435-01-01"),
        kept("copy-elsewhere", "1440-01-01", { playthroughId: "else" as PlaythroughId }),
        entry("file", "1400-01-01", { batch: 0 }),
        entry("other", "1435-01-01", { playthroughId: "else" as PlaythroughId, batch: 0 }),
        { ...entry("missing", "1420-01-01"), problem: { kind: "missing" } },
      ],
      openEntry: undefined,
    });
    expect(saves.map((x) => x.key)).toEqual([
      "upload:open",
      "local:file",
      "upload:upload",
      "local:copy-missing",
      "local:copy-alone",
      "local:copy-beside-other",
    ]);
    expect(leftOut).toEqual([]);
  });

  it("adds the open save when no list has it", () => {
    const { saves } = mergeCampaign({
      open: openUpload("z", "1500-01-01"),
      uploads: [upload("a", "1350-06-02")],
      entries: [],
      openEntry: undefined,
    });
    expect(saves.map((x) => [x.key, x.isOpen])).toEqual([
      ["upload:a", false],
      ["open", true],
    ]);
  });
});

describe("campaignKeyFor", () => {
  const p = toPlaythroughId("p");

  it("matches the server's key", () => {
    expect(campaignKeyFor({ playthroughId: p, multiplayer: true, userId: "u" })).toBe("p");
    expect(campaignKeyFor({ playthroughId: p, multiplayer: false, userId: "u" })).toBe("p:u");
  });

  it("has no key for a single-player save of an unknown user", () => {
    expect(campaignKeyFor({ playthroughId: p, multiplayer: false, userId: null })).toBeNull();
    expect(
      campaignKeyFor({ playthroughId: toPlaythroughId(""), multiplayer: true, userId: "u" }),
    ).toBeNull();
    expect(campaignKeyFor({ playthroughId: null, multiplayer: true, userId: "u" })).toBeNull();
  });
});

it("shows one open point at the parsed date before the local metadata is updated", () => {
  const local = entry("open", "1400-01-01");
  const { saves } = mergeCampaign({
    open: openLocal("1450-01-01"),
    uploads: [upload("later", "1450-01-01")],
    entries: [local],
    openEntry: local,
  });
  expect(saves.map((save) => [save.key, save.date, save.isOpen])).toEqual([
    ["local:open", { year: 1450, month: 1, day: 1 }, true],
  ]);
});
