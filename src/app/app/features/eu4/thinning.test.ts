import { expect, it } from "vitest";
import { savesToThin } from "./thinning";

type Line = { from?: string; year?: number; count: number };
type Campaign = [
  lines: Record<string, Line | Line[]>,
  kinds?: { given?: string[]; unkept?: string[] },
];

/**
 * Lines of saves, named `a0 a1 …` by the key of each line, and what each was
 * played on from. The watch kept all but those that the player gave, and those
 * that are not kept.
 */
function campaign(...[lines, { given = [], unkept = [] } = {}]: Campaign) {
  const parents = new Map<string, string | null>();
  const saves = Object.entries(lines).flatMap(([key, line]) => {
    const years = [line].flat();
    let parent = years[0].from ?? null;
    return years
      .flatMap(({ year = 1500, count }) => Array.from({ length: count }, () => year))
      .map((year, i) => {
        const id = `${key}${i}`;
        parents.set(id, parent);
        parent = id;
        return {
          id,
          year,
          copy: unkept.includes(id) ? null : `${id}.eu4`,
          byWatch: !given.includes(id),
        };
      });
  });
  return { saves, parents };
}

it.each<[string, Campaign, string | null, string]>([
  ["the last 12 saves stay", [{ a: { count: 12 } }], null, ""],
  ["and the first of the year", [{ a: { count: 16 } }], null, "a1 a2 a3"],
  [
    "each year has its first save",
    [
      {
        a: [
          { year: 1500, count: 3 },
          { year: 1501, count: 3 },
          { year: 1502, count: 12 },
        ],
      },
    ],
    null,
    "a1 a2 a4 a5",
  ],
  [
    "yearly saves all stay",
    [{ a: Array.from({ length: 40 }, (_, i) => ({ year: 1500 + i, count: 1 })) }],
    null,
    "",
  ],
  [
    "both sides of a fork stay, and the last saves of each line",
    [{ a: { count: 20 }, b: { from: "a3", count: 15 } }],
    null,
    "a1 a2 a5 a6 a7 b1 b2",
  ],
  [
    "also when the browser has no copy of one side",
    [{ a: { count: 20 }, b: { from: "a3", count: 1 } }, { unkept: ["b0"] }],
    null,
    "a5 a6 a7",
  ],
  [
    "saves without a copy, as in a full storage, do not take the place of copies",
    [{ a: { count: 28 } }, { unkept: Array.from({ length: 12 }, (_, i) => `a${i + 16}`) }],
    null,
    "a1 a2 a3",
  ],
  [
    "nor of the first copy of a year",
    [
      {
        a: [
          { year: 1500, count: 3 },
          { year: 1501, count: 15 },
        ],
      },
      { unkept: ["a3"] },
    ],
    null,
    "a1 a2 a5",
  ],
  ["what the player gave stays", [{ a: { count: 16 } }, { given: ["a2"] }], null, "a1 a3"],
  ["the open save stays", [{ a: { count: 16 } }], "a2", "a1 a3"],
])("%s", (_, args, open, thinned) => {
  const { saves, parents } = campaign(...args);
  const old = savesToThin(saves, parents, open);
  expect(old.map((x) => x.id).join(" ")).toBe(thinned);
  // The next save of a line then follows the one before the deleted ones, and all of them stay.
  const gone = new Set(old.map((x) => x.id));
  const left = saves.filter((x) => !gone.has(x.id));
  const parentOf = (id: string): string | null => {
    const parent = parents.get(id) ?? null;
    return parent !== null && gone.has(parent) ? parentOf(parent) : parent;
  };
  const again = new Map(left.map((x) => [x.id, parentOf(x.id)]));
  expect(savesToThin(left, again, open)).toEqual([]);
});

it("leaves a save without a place in the campaign", () => {
  const { saves, parents } = campaign({ a: { count: 16 } });
  parents.delete("a1");
  expect(savesToThin(saves, parents, null).map((x) => x.id)).toEqual(["a2", "a3"]);
});
