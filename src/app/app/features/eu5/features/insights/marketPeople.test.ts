import { describe, expect, it } from "vitest";
import type { MarketPeopleRow } from "@/wasm/wasm_eu5";
import { formatShare } from "../../numberFormatting";
import {
  byPopType,
  columnMedians,
  compareRows,
  hoverShares,
  median,
  rankAmong,
  selectionMode,
  compareNames,
  stackOffsets,
  stripScale,
  stripSpread,
  zeroCount,
} from "./marketPeople";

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
    ranks: {
      people: { rank: key, tied: 1 },
      marketValue: { rank: key, tied: 1 },
      valuePerMillion: { rank: key, tied: 1 },
      typeShares: types.map(() => ({ rank: key, tied: 1 })),
    },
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

describe("compareRows", () => {
  it("drops a type only when every market and the median have none", () => {
    const selected = [row(1, [90, 10, 0, 0, 0, 0, 0, 0]), row(2, [99, 0, 0, 0, 0, 0, 0, 1])];
    const medians = columnMedians([...selected, row(3, [50, 0, 50])]);
    const labels = compareRows(selected, medians).map((r) => r.label);
    expect(labels).toEqual(["People", "Value", "Per 1M", "Peasants", "Laborers", "Tribesmen"]);
    const all = compareRows(selected, {
      ...medians,
      shares: byPopType((i) => [0.5, 0, 0.1][i] ?? 0),
    });
    expect(all.map((r) => r.label)).toContain("Burghers");
  });

  it("keeps none apart from a trace", () => {
    const rows = compareRows([row(1, [99_999, 1]), row(2, [100_000])], columnMedians([]));
    const laborers = rows.find((r) => r.label === "Laborers")!;
    expect(laborers.cells.map((c) => formatShare(c.value))).toEqual(["<0.01%", "0%"]);
    expect(laborers.cells.map((c) => c.market)).toEqual([1, 2]);
  });
});

describe("stripScale", () => {
  it("ends over the largest share of the markets of 100,000 people or more", () => {
    const rows = [row(1, [900_000, 100_000]), row(2, [500_000, 500_000]), row(3, [300, 700])];
    expect(stripScale(rows, 0)).toEqual({ end: 1, past: false });
    // The tiny market's 70% laborers sits past the 50% end.
    expect(stripScale(rows, 1)).toEqual({ end: 0.5, past: true });
  });

  it("uses the small markets when no large market has the type", () => {
    const rows = [row(1, [200_000, 0]), row(2, [50, 50])];
    expect(stripScale(rows, 1)).toEqual({ end: 0.5, past: false });
  });

  it("uses every market when none has 100,000 people", () => {
    expect(stripScale([row(1, [30, 70]), row(2, [80, 20])], 1)).toEqual({ end: 0.8, past: false });
  });
});

describe("zeroCount", () => {
  it("counts markets with none only where 5% of markets or more have none", () => {
    const rows = Array.from({ length: 40 }, (_, i) => row(i, [100, i < 2 ? 1 : 0, i < 39 ? 1 : 0]));
    expect(zeroCount(rows, 1)).toBe(38);
    expect(zeroCount(rows, 2)).toBeNull();
    expect(zeroCount(rows, 0)).toBeNull();
  });
});

describe("stackOffsets", () => {
  it("stacks close dots up and down and keeps them in the band", () => {
    const offsets = stackOffsets([0.1, 0.1, 0.1, 0.5], 0.02, 0.3, 0.4);
    expect(offsets).toEqual([0, -0.3, 0.3, 0]);
  });

  it("packs a tall stack closer, so each dot keeps its own place", () => {
    const offsets = stackOffsets([0.1, 0.1, 0.1, 0.1, 0.1, 0.1], 0.02, 0.3, 0.4);
    expect(offsets.every((o) => Math.abs(o) <= 0.4 + 1e-12)).toBe(true);
    expect(new Set(offsets).size).toBe(6);
  });

  it("leaves dots apart on the midline", () => {
    expect(stackOffsets([0.3, 0.1, 0.6], 0.02, 0.3, 0.4)).toEqual([0, 0, 0]);
  });

  it("packs a dense run into the nearest free slots, above and below in turn", () => {
    // Each dot meets only the one before it, so the run needs one slot each side.
    const xs = [0, 0.01, 0.02, 0.03, 0.04, 0.05, 0.06];
    expect(stackOffsets(xs, 0.015, 0.3, 0.4)).toEqual([0, -0.3, 0, 0.3, 0, -0.3, 0]);
  });

  it("gives dots that meet each other different slots", () => {
    const xs = [0, 0.004, 0.008, 0.012, 0.016, 0.02, 0.03, 0.035];
    const gap = 0.01;
    const offsets = stackOffsets(xs, gap, 0.3, 0.4);
    for (let a = 0; a < xs.length; a++) {
      for (let b = a + 1; b < xs.length; b++) {
        if (Math.abs(xs[a]! - xs[b]!) < gap) expect(offsets[a]).not.toBe(offsets[b]);
      }
    }
  });

  it("keeps every dot of a tall stack inside the band", () => {
    const offsets = stackOffsets(Array<number>(40).fill(0), 0.02, 0.3, 0.33);
    expect(Math.max(...offsets.map(Math.abs))).toBeLessThanOrEqual(0.33 + 1e-12);
    expect(new Set(offsets).size).toBe(40);
  });
});

describe("compareNames", () => {
  it("sorts letters with marks beside their base letters", () => {
    const names = ["Zadar", "Ōsaka", "Đakovo", "Ākra", "Delhi", "Bruges"];
    expect([...names].sort(compareNames)).toEqual([
      "Ākra",
      "Bruges",
      "Đakovo",
      "Delhi",
      "Ōsaka",
      "Zadar",
    ]);
  });
});

describe("stripSpread", () => {
  it("gives each market and type a stable place from 0 to 1", () => {
    expect(stripSpread(4, 2)).toBe(stripSpread(4, 2));
    expect(stripSpread(4, 2)).not.toBe(stripSpread(4, 3));
    for (let key = 0; key < 200; key++) {
      const v = stripSpread(key, 7);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe("rankAmong", () => {
  it("names the count it ranks among, and marks a tie", () => {
    expect(rankAmong({ rank: 3, tied: 1 }, 148)).toBe("#3 of 148");
    expect(rankAmong({ rank: 1, tied: 56 }, 148)).toBe("=#1 of 148");
  });
});

describe("hoverShares", () => {
  it("skips the types a market has none of", () => {
    const shares = hoverShares(row(1, [75, 0, 20, 0, 0, 0, 0, 5]).people);
    expect(shares).toEqual([
      { type: 0, share: 0.75 },
      { type: 2, share: 0.2 },
      { type: 7, share: 0.05 },
    ]);
  });
});
