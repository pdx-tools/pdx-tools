import { describe, expect, it } from "vitest";
import { userId } from "@/lib/auth";
import { campaignKeyFor } from "./campaignKey";
import { mergeCampaign } from "./campaignSaves";
import type { CampaignUpload } from "./campaignSaves";
import type { LocalSaveEntry } from "./localSaves";
import { toPlaythroughId } from "./types";
import type { CampaignGame, PlaythroughId, OpenSave } from "./types";

const CAMPAIGN = "camp" as PlaythroughId;

const upload = (id: string, date: string, user = "Alice", hash = id): CampaignUpload => ({
  game: "eu5",
  id,
  date,
  upload_time: "2026-12-01T00:00:00Z",
  hash,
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
    written = 0,
    hash = null,
  }: {
    playthroughId?: PlaythroughId | null;
    batch?: number;
    written?: number;
    hash?: string | null;
  } = {},
): LocalSaveEntry => {
  const [year, month, day] = (date ?? "1-1-1").split("-").map(Number);
  return {
    id,
    game: "eu5",
    file: new File([], `${id}.eu5`, { lastModified: written }),
    identity: date === null ? null : { playthroughId, date: { year, month, day } },
    kept: null,
    problem: null,
    hash,
    history: null,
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
  source: { kind: "local", entryId: null, file: new File([], "local.eu5") },
});

describe("mergeCampaign", () => {
  it("keeps both local saves of one date, in the order they were written", () => {
    const saves = mergeCampaign({
      open: openUpload("c", "1450-01-01"),
      uploads: [upload("c", "1450-01-01")],
      entries: [
        entry("manual", "1400-01-01", { written: 2 }),
        entry("auto", "1400-01-01", { written: 1 }),
      ],
      openEntry: undefined,
    });
    expect(saves.map((x) => x.key)).toEqual(["local:auto", "local:manual", "upload:c"]);
  });

  it("shows a local save and its upload as one, unless their hashes differ", () => {
    const keys = (hash: string | null, game: CampaignGame = "eu5") =>
      mergeCampaign({
        open: { ...openUpload("a", "1350-06-02"), game },
        uploads: [upload("b", "1400-01-01", "Bob"), upload("a", "1350-06-02")].map((x) => ({
          ...x,
          game,
        })),
        entries: [{ ...entry("l1", "1400-01-01", { hash }), game }],
        openEntry: undefined,
      }).map(({ key, source }) =>
        source.kind === "local" ? { key, upload: source.upload?.userName } : key,
      );
    const local = { key: "local:l1", upload: undefined };
    expect(keys("b")).toEqual(["upload:a", { ...local, upload: "Bob" }]);
    // Only analysis hashes an EU5 save. Each EU4 save has a hash once it is read.
    expect(keys(null)).toEqual(["upload:a", { ...local, upload: "Bob" }]);
    expect(keys(null, "eu4")).toEqual(["upload:a", local, "upload:b"]);
    // Written after every local save, as its upload time says.
    expect(keys("other")).toEqual(["upload:a", local, "upload:b"]);
  });

  it("finds the local save of an upload by its hash", () => {
    const saves = mergeCampaign({
      open: openUpload("a", "1350-06-02"),
      uploads: [upload("b", "1400-01-01", "Bob"), upload("a", "1350-06-02")],
      entries: [
        entry("l1", "1400-01-01", { hash: "b", written: 1 }),
        entry("l2", "1400-01-01", { written: 2 }),
      ],
      openEntry: undefined,
    });
    expect(
      saves.map((x) => x.source.kind === "local" && [x.name, x.source.upload?.userName ?? null]),
    ).toEqual([false, ["l1.eu5", "Bob"], ["l2.eu5", null]]);
  });

  it("orders saves by date and marks the open upload", () => {
    const saves = mergeCampaign({
      open: openUpload("b", "1400-01-01"),
      uploads: [upload("c", "1450-01-01"), upload("b", "1400-01-01"), upload("a", "1350-06-02")],
      entries: [],
      openEntry: undefined,
    });
    expect(saves.map((x) => x.key)).toEqual(["upload:a", "upload:b", "upload:c"]);
    expect(saves.map((x) => x.isOpen)).toEqual([false, true, false]);
  });

  it("keeps an upload over a local file that cannot open", () => {
    const saves = mergeCampaign({
      open: openUpload("a", "1350-06-02"),
      uploads: [upload("b", "1400-01-01", "Bob"), upload("a", "1350-06-02")],
      entries: [{ ...entry("l1", "1400-01-01"), problem: "missing" }],
      openEntry: undefined,
    });
    expect(saves.map((x) => x.key)).toEqual(["upload:a", "upload:b"]);
  });

  it("keeps the open upload over a local file of its date, and names the one of its content", () => {
    const entryOf = (hash: string | null) =>
      mergeCampaign({
        open: openUpload("a", "1350-06-02"),
        uploads: [upload("a", "1350-06-02")],
        entries: [entry("l1", "1350-06-02", { hash })],
        openEntry: undefined,
      }).map((x) => [x.key, x.source.entryId]);
    expect(entryOf("a")).toEqual([["upload:a", "l1"]]);
    expect(entryOf(null)).toEqual([["upload:a", null]]);
  });

  it("shows a file of another campaign from the drop of the open save, with a warning", () => {
    const local = entry("open", "1400-01-01");
    const saves = mergeCampaign({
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
    const saves = mergeCampaign({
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
    const saves = mergeCampaign({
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

  it("keeps a save of another campaign apart from an upload of its date", () => {
    const local = entry("open", "1400-01-01");
    const saves = mergeCampaign({
      open: openLocal("1400-01-01"),
      uploads: [upload("b", "1410-01-01")],
      entries: [local, entry("other", "1410-01-01", { playthroughId: "else" as PlaythroughId })],
      openEntry: local,
    });
    expect(saves.map((x) => x.key)).toEqual(["local:open", "local:other", "upload:b"]);
  });

  it("adds the open save when no list has it", () => {
    const saves = mergeCampaign({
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
  const saves = mergeCampaign({
    open: openLocal("1450-01-01"),
    uploads: [upload("later", "1450-01-01")],
    entries: [local],
    openEntry: local,
  });
  expect(saves.map((save) => [save.key, save.date, save.isOpen])).toEqual([
    ["local:open", { year: 1450, month: 1, day: 1 }, true],
  ]);
});
