import { expect, it } from "vitest";
import type { AnalysisSave } from "@/features/eu4/analysis/campaignSaves";
import { baselineOf, sinceHead, emptyText, manaReading, manaFigure, notCarried } from "./mana";

const save = (year: number, month = 1, day = 1) =>
  ({ date: { year, month, day } }) as unknown as AnalysisSave;

it("counts since from the watched session, else from the save before", () => {
  const columns = [save(1444, 11, 11), save(1521, 3), save(1525, 3), save(1527, 1, 27)];
  // Watching began at 1521: since counts from there, else from the save before.
  expect(baselineOf(3, 1)).toEqual({ column: 1 });
  expect(baselineOf(3, -1)).toEqual({ column: 2 });
  expect(baselineOf(0, -1)).toBeNull();
  expect(sinceHead(columns, { column: 1 }, 1)).toBe("since watching");
  expect(sinceHead(columns, { column: 2 }, -1)).toBe("since 1525 Mar 1");
});

it("asks for the chosen types and uses", () => {
  const view = { types: "dip", use: "develop", pool: "mil" } as const;
  expect(manaFigure("country", view)).toEqual({ kind: "spent", types: ["dip"], uses: ["develop"] });
  const all = manaFigure("country", { ...view, use: "all" });
  expect(all.kind === "spent" && new Set(all.uses).size).toBe(8);
  expect(manaFigure("banked", view)).toEqual({ kind: "pool", type: "mil" });
  const held = (...tags: string[]) => ({ lineage: { tags: tags.map((tag) => ({ tag })) } });
  expect(notCarried([held("ALO", "NBI"), held("MAM")], ["NBI", "RYU", "MAM"])).toEqual(["RYU"]);
});

it("says what was not spent", () => {
  const military = { types: "mil", use: "stability", pool: "adm" } as const;
  const empty = {
    reading: false,
    failed: false,
    hasResult: true,
    allSpentNothing: true,
    view: military,
  };
  expect(emptyText(empty)).toBe("No country of the chart spent military mana on stability.");
  expect(emptyText({ ...empty, view: { ...military, types: "all", use: "all" } })).toBe(
    "No country of the chart spent mana.",
  );
  expect(emptyText({ ...empty, allSpentNothing: false })).toBe(
    "No mana figures for the chart's countries.",
  );
  expect(emptyText({ ...empty, reading: true })).toMatch(/^Reading/);
  expect(emptyText({ ...empty, failed: true, reading: true })).toBeNull();
  // Stopped before the first snapshot: no result, nothing reading, and the band says why.
  expect(emptyText({ ...empty, hasResult: false })).toBeNull();
  const idle = { countriesLoading: false, queryLoading: false, campaignReading: false };
  expect(manaReading({ ...idle, hasResult: false })).toBe(false);
  expect(manaReading({ ...idle, campaignReading: true, hasResult: false })).toBe(true);
  expect(manaReading({ ...idle, campaignReading: true, hasResult: true })).toBe(false);
  expect(manaReading({ ...idle, countriesLoading: true, hasResult: true })).toBe(true);
});
