import { expect, it } from "vitest";
import { mergeCampaign } from "@/features/campaign/campaignSaves";
import { linesOf } from "@/features/campaign/lines";
import type { LocalSaveEntry } from "@/features/campaign/localSaves";
import type { OpenSave, PlaythroughId } from "@/features/campaign/types";
import { userId } from "@/lib/auth";
import { chooseUploads, uploadableSaves } from "./hooks";

it("sends the kept saves that lead to the open one, without what is uploaded, oldest first", () => {
  const playthroughId = "campaign" as PlaythroughId;
  const entry = (id: string, year: number, written: number): LocalSaveEntry => ({
    id,
    game: "eu4",
    file: new File([], `${id}.eu4`, { lastModified: written }),
    identity: { playthroughId, date: { year, month: 1, day: 1 } },
    kept: id === "unkept" ? false : id,
    problem: null,
    hash: `hash of ${id}`,
    history: null,
    batch: 0,
  });
  // The player went back to `c`, so `d` was abandoned for the open save.
  const open = entry("open", 1480, 6);
  const entries = [
    open,
    entry("d", 1470, 4),
    entry("unkept", 1465, 5),
    entry("c", 1460, 3),
    entry("b", 1450, 2),
    entry("a", 1444, 1),
  ];
  const parents = new Map([
    ["a", null],
    ["b", "a"],
    ["c", "b"],
    ["d", "c"],
    ["unkept", "c"],
    ["open", "unkept"],
  ]);
  const upload = (id: string, date: string, hash: string) => ({
    game: "eu4" as const,
    id,
    date,
    hash,
    upload_time: "2026-12-01T00:00:00Z",
    filename: `${id}.eu4`,
    user_id: userId("1"),
    user_name: "nick",
  });
  const saves = mergeCampaign({
    open: {
      ...open.identity!,
      game: "eu4",
      multiplayer: false,
      name: open.file.name,
      source: { kind: "local", entryId: open.id, file: open.file },
    } satisfies OpenSave,
    // One has the content of `b`, and one only the date of `a`.
    uploads: [upload("u1", "1450-01-01", "hash of b"), upload("u2", "1444-01-01", "another")],
    entries,
    openEntry: open,
  });
  const lines = linesOf(saves, parents, null);
  const nav = { line: lines.open, lines, openIndex: lines.open.findIndex((x) => x.isOpen) };
  const offered = uploadableSaves(open, nav, entries);
  const sends = (earlier: number, sent: string[] = []) =>
    chooseUploads(offered, earlier, sent).unsent.map((x) => x.file.name);
  expect(sends(0)).toEqual(["open.eu4"]);
  expect(sends(2)).toEqual(["c.eu4", "open.eu4"]);
  expect(sends(3)).toEqual(["a.eu4", "c.eu4", "open.eu4"]);
  expect(sends(3, ["a"])).toEqual(["c.eu4", "open.eu4"]);
});
