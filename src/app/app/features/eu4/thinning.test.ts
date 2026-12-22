import { expect, it } from "vitest";
import { savesToThin } from "./thinning";

type Line = { from?: string; year?: number; count: number };

/** Lines of saves, named `a0 a1 …` by the key of each line, and what each was played on from. */
function campaign(lines: Record<string, Line | Line[]>, given: string[] = []) {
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
        return { id, year, byWatch: !given.includes(id) };
      });
  });
  return { saves, parents };
}

it.each<[string, Parameters<typeof campaign>, string, string]>([
  ["the last 12 saves stay", [{ a: { count: 12 } }], "", ""],
  ["and the first of the year", [{ a: { count: 16 } }], "", "a1 a2 a3"],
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
    "",
    "a1 a2 a4 a5",
  ],
  [
    "yearly saves all stay",
    [{ a: Array.from({ length: 40 }, (_, i) => ({ year: 1500 + i, count: 1 })) }],
    "",
    "",
  ],
  [
    "both sides of a fork stay, and the last saves of each line",
    [{ a: { count: 20 }, b: { from: "a3", count: 15 } }],
    "",
    "a1 a2 a5 a6 a7 b1 b2",
  ],
  ["what the player gave stays", [{ a: { count: 16 } }, ["a2"]], "", "a1 a3"],
  ["what is in use stays", [{ a: { count: 16 } }], "a1 a3", "a2"],
])("%s", (_, args, inUse, thinned) => {
  const { saves, parents } = campaign(...args);
  expect(savesToThin(saves, parents, new Set(inUse.split(" "))).join(" ")).toBe(thinned);
});

it("leaves a save without a place in the campaign", () => {
  const { saves, parents } = campaign({ a: { count: 16 } });
  parents.delete("a1");
  expect(savesToThin(saves, parents, new Set())).toEqual(["a2", "a3"]);
});
