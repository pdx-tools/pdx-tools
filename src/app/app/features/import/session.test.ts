import { expect, it } from "vitest";
import { parseLaunch, parseOffer } from "./session";

const offer = (saves: unknown, version: unknown = 1) => parseOffer({ version, saves });

it("accepts a campaign of EU4 saves with sizes", () => {
  const saves = [
    { name: "ita1.eu4", size: 10 },
    { name: "ita1.eu4", size: 0, extra: true },
  ];
  expect(offer(saves)).toEqual([
    { name: "ita1.eu4", size: 10 },
    { name: "ita1.eu4", size: 0 },
  ]);
});

it.each([
  ["another version", [{ name: "a.eu4", size: 1 }], 2],
  ["no saves", [], 1],
  ["a name that is a path", [{ name: "../a.eu4", size: 1 }], 1],
  ["a file that is no save", [{ name: "a.zip", size: 1 }], 1],
  ["a size that is no byte count", [{ name: "a.eu4", size: 1.5 }], 1],
  [
    "saves of two games",
    [
      { name: "a.eu4", size: 1 },
      { name: "b.eu5", size: 1 },
    ],
    1,
  ],
  [
    "several saves of a game without campaigns",
    [
      { name: "a.ck3", size: 1 },
      { name: "b.ck3", size: 1 },
    ],
    1,
  ],
])("refuses an offer of %s", (_, saves, version) => {
  expect(offer(saves, version)).toBeTypeOf("string");
});

it("takes a port and token from the fragment", () => {
  expect(parseLaunch("#port=41799&token=AbCd_-0123456789xyz")).toEqual({
    port: 41799,
    token: "AbCd_-0123456789xyz",
  });
});

it.each([
  ["no fragment", ""],
  ["no token", "#port=41799"],
  ["a port out of range", "#port=70000&token=AbCd_-0123456789xyz"],
  ["a well-known port", "#port=80&token=AbCd_-0123456789xyz"],
  ["a port that is no number", "#port=0x10&token=AbCd_-0123456789xyz"],
  ["a token that is a path", "#port=41799&token=../../../evil/path"],
  ["a token too short to guess", "#port=41799&token=abc"],
])("refuses a fragment with %s", (_, hash) => {
  expect(parseLaunch(hash)).toBeNull();
});
