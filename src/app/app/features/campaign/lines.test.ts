import { expect, it } from "vitest";
import { linesOf } from "./lines";
import type { CampaignSave } from "./types";

/**
 * The player went back to `b` twice: `c d` was abandoned for `e f`, and later
 * `g` was played on from `b` too. The order of `written` is the order of the
 * letters. `up` is an upload that the browser has no copy of.
 */
const parents = new Map([
  ["a", null],
  ["b", "a"],
  ["c", "b"],
  ["d", "c"],
  ["e", "b"],
  ["f", "e"],
  ["g", "b"],
]);
const years = { a: 1450, b: 1460, up: 1465, c: 1470, e: 1471, g: 1472, d: 1480, f: 1490 };

const saves = (open: string, without = ""): CampaignSave[] =>
  Object.entries(years)
    .filter(([id]) => id !== without)
    .map(([id, year]) => ({
      key: id,
      name: `${id}.eu4`,
      date: { year, month: 1, day: 1 },
      written: id === "up" ? 1000 : id.charCodeAt(0),
      isOpen: id === open,
      source:
        id === "up"
          ? { kind: "upload", saveId: id, uploaderId: null, userName: "", entryId: null }
          : { kind: "local", entryId: id, upload: null, sameDate: null, kept: id },
      membership: "same",
      problem: null,
    }));
const names = (line: readonly CampaignSave[]) => line.map((x) => x.key).join(" ");

it.each([
  ["a campaign opens on the line written last", null, "g", "a b up g"],
  ["also from a save that lines share", null, "b", "a b up g"],
  ["a save of another line changes to its line", "g", "c", "a b up c d"],
  ["a step into the shared past keeps the line", "c", "a", "a b up c d"],
  ["and so does the step back", "c", "d", "a b up c d"],
  ["an upload without a copy keeps the line", "f", "up", "a b up e f"],
  ["a line whose save is gone gives way to the last", "gone", "a", "a b up g"],
])("%s", (_, key, open, expected) => {
  expect(names(linesOf(saves(open), parents, key).open)).toBe(expected);
});

it("lists each other line after the save that it left, the one written last first", () => {
  const { others } = linesOf(saves("d"), parents, null);
  expect(others.map((x) => [x.from?.key, names(x.saves)])).toEqual([
    ["b", "g"],
    ["b", "e f"],
  ]);
});

it("has only what the open save was played on from in its past", () => {
  const pastOf = (open: string) => names(linesOf(saves(open), parents, null).past);
  expect(pastOf("f")).toBe("a b e f");
  expect(pastOf("b")).toBe("a b");
  expect(pastOf("up")).toBe("");
});

it("keeps saves of lines that no save connects", () => {
  const { open, others } = linesOf(saves("f", "b"), parents, null);
  expect(names(open)).toBe("up e f");
  expect(others.map((x) => [x.from, names(x.saves)])).toEqual([
    [null, "g"],
    [null, "c d"],
    [null, "a"],
  ]);
});
