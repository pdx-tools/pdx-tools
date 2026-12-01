import { describe, expect, it } from "vitest";
import type { MarketPeopleRow } from "@/wasm/wasm_eu5";
import { formatShare } from "../../numberFormatting";
import { columnMedians, compareOwners, compareRows, median, selectionMode } from "./marketPeople";

function row(
  key: number,
  byType: number[],
  extra: { tag?: string; value?: number; inScope?: boolean } = {},
): MarketPeopleRow {
  const total = byType.reduce((a, b) => a + b, 0);
  const types = [0, 0, 0, 0, 0, 0, 0, 0].map((_, i) => byType[i] ?? 0);
  return {
    market: { market: { key, name: `M${key}` }, anchorLocationIdx: key, colorHex: "#000000" },
    owner: extra.tag
      ? ({ tag: extra.tag, country: { key, name: extra.tag } } as MarketPeopleRow["owner"])
      : null,
    marketValue: extra.value ?? 0,
    valuePerMillion: total ? ((extra.value ?? 0) / total) * 1e6 : 0,
    people: { total, unowned: 0, byType: types as MarketPeopleRow["people"]["byType"] },
    inScope: extra.inScope ?? true,
  } as MarketPeopleRow;
}

describe("selectionMode", () => {
  const rows = Array.from({ length: 8 }, (_, i) => row(i, [100], { inScope: i < 6 }));

  it("shows every market with no selection", () => {
    const mode = selectionMode(rows, true);
    expect(mode.kind).toBe("world");
    expect(mode.rows).toHaveLength(8);
  });

  it("puts one to five selected markets side by side and lists more", () => {
    const few = rows.map((r, i) => ({ ...r, inScope: i < 5 }));
    expect(selectionMode(few, false)).toMatchObject({ kind: "few" });
    expect(selectionMode(few, false).rows).toHaveLength(5);
    const one = rows.map((r, i) => ({ ...r, inScope: i === 3 }));
    expect(selectionMode(one, false)).toMatchObject({ kind: "few" });
    expect(selectionMode(rows, false)).toMatchObject({ kind: "many" });
    expect(selectionMode(rows, false).rows).toHaveLength(6);
  });
});

describe("columnMedians", () => {
  it("takes each column's median, the mean of the middle two for an even count", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBe(0);
    const medians = columnMedians([
      row(1, [50, 50], { value: 10 }),
      row(2, [100, 0], { value: 30 }),
      row(3, [25, 75], { value: 20 }),
    ]);
    expect(medians.people).toBe(100);
    expect(medians.marketValue).toBe(20);
    expect(medians.shares[0]).toBe(0.5);
    expect(medians.shares[1]).toBe(0.5);
    expect(medians.shares[7]).toBe(0);
  });
});

describe("compareOwners", () => {
  it("groups each owner's markets by tag and puts markets with no owner last", () => {
    const rows = [
      row(1, [1], { tag: "TER" }),
      row(2, [1]),
      row(3, [1], { tag: "ENG" }),
      row(4, [1], { tag: "TER" }),
    ];
    expect([...rows].sort(compareOwners).map((r) => r.market.market.key)).toEqual([3, 1, 4, 2]);
  });
});

describe("compareRows", () => {
  it("drops a type only when every market and the median have none", () => {
    const selected = [row(1, [90, 10, 0, 0, 0, 0, 0, 0]), row(2, [99, 0, 0, 0, 0, 0, 0, 1])];
    const medians = columnMedians([...selected, row(3, [50, 0, 50])]);
    const labels = compareRows(selected, medians).map((r) => r.label);
    expect(labels).toEqual(["People", "Value", "Per 1M", "Peasants", "Laborers", "Tribesmen"]);
    const all = compareRows(selected, { ...medians, shares: [0.5, 0, 0.1, 0, 0, 0, 0, 0] });
    expect(all.map((r) => r.label)).toContain("Burghers");
  });

  it("keeps none apart from a trace", () => {
    const rows = compareRows([row(1, [99_999, 1]), row(2, [100_000])], columnMedians([]));
    const laborers = rows.find((r) => r.label === "Laborers")!;
    expect(laborers.values.map(formatShare)).toEqual(["<0.01%", "0%"]);
  });
});
