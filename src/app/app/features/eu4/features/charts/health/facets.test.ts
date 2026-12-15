import { describe, expect, it } from "vitest";
import type { CountryHealth } from "@/wasm/wasm_eu4";
import {
  GRID_FACETS,
  cellText,
  classify,
  facetOf,
  lobby,
  rank,
  reference,
  sortRows,
  standouts,
} from "./facets";
import type { Facet, FacetKey, Lobby } from "./facets";
import { duel2, large29, late16, typical9 } from "./fixture";

type Fixture = typeof typical9;

/** A country of a fixture row; what the fixture leaves out is unremarkable */
function country([tag, name, ...v]: Fixture[number]): CountryHealth {
  const n = (i: number) => v[i] as number;
  const general = v[9];
  const units = { count: 0, strength: 0 };
  return {
    tag,
    name,
    income: n(0),
    treasury: n(1),
    loans: 0,
    monthlyBalance: 0,
    development: n(2),
    inflation: 0,
    army: n(3),
    manpower: Math.max(0, n(4)),
    netManpower: n(4),
    maxManpower: n(5),
    landMorale: { total: n(6) },
    discipline: { total: n(7) },
    professionalism: v[8] ?? undefined,
    armyTradition: 50,
    bestGeneral:
      general == null ? undefined : { name: "", fire: general, shock: 0, maneuver: 0, siege: 0 },
    warships: n(10),
    navalMorale: undefined,
    navyTradition: 50,
    bestAdmiral: undefined,
    technology: { adm: n(11), dip: n(11), mil: n(11) },
    ideasUnlocked: n(12),
    stability: n(13),
    warExhaustion: 0,
    overextension: 0,
    wars: [],
    armedForces: {
      bestGeneral: undefined,
      bestAdmiral: undefined,
      infantryUnits: units,
      cavalryUnits: units,
      artilleryUnits: units,
      mercenaryUnits: units,
      armySize: n(3),
      heavyShipUnits: n(10),
      lightShipUnits: 0,
      galleyUnits: 0,
      transportUnits: 0,
      maxManpower: n(5),
      netManpower: n(4),
      navalMorale: undefined,
    },
  };
}

const countries = (fixture: Fixture) => fixture.map(country);
const row = (l: Lobby, tag: string) => l.rows.find((x) => x.tag === tag)!;
const cls = (l: Lobby, tag: string, key: FacetKey) => classify(row(l, tag), facetOf(key), l);
const chips = (xs: { facet: Facet }[]) => xs.map((x) => x.facet.short);

describe("classify", () => {
  it("leaves the lobby where a runaway leader is: Spain is +3, the others hold", () => {
    const rows = countries(typical9);
    const l = lobby(rows);
    expect(cls(l, "SPA", "income")).toBe(3);
    const twice = lobby(rows.map((x) => (x.tag === "SPA" ? { ...x, income: x.income * 2 } : x)));
    for (const x of rows.filter((x) => x.tag !== "SPA")) {
      expect(cls(twice, x.tag, "income")).toBe(cls(l, x.tag, "income"));
    }
  });

  it("is the worst for no army and nothing for no value", () => {
    const rows = countries(typical9);
    rows[0] = { ...rows[0], army: 0, professionalism: undefined, warships: 0 };
    const l = lobby(rows);
    expect(cls(l, "TUR", "army")).toBe(-3);
    expect(cls(l, "TUR", "professionalism")).toBeNull();
    expect(cls(l, "TUR", "navy")).toBeNull();
    expect(cellText(row(l, "TUR"), facetOf("navy"), l)).toBe("–");
  });

  it("reads stability below +1 only, and discipline at the median as nothing", () => {
    const rows = countries(typical9);
    const l = lobby(rows.map((x, i) => ({ ...x, stability: [1, 0, -1, 3][i] ?? 2 })));
    expect([0, 1, 2, 3].map((i) => classify(l.rows[i], facetOf("stability"), l))).toEqual([
      0, -1, -2, 0,
    ]);
    const disc = l.medians.get("discipline")!;
    const atMedian = lobby(rows.map((x) => ({ ...x, discipline: { total: disc } })));
    expect(cls(atMedian, "TUR", "discipline")).toBe(0);
  });

  it("measures whole-number facets against a whole median: one tech behind shows", () => {
    // Four at 13 and four at 14: a median of 13.5 would hide the gap
    const l = lobby(countries(duel2));
    expect([cls(l, "DAN", "tech"), cls(l, "HAB", "tech")]).toEqual([-1, 0]);
  });

  it("prints a manpower deficit in men, a trouble that never turns blue", () => {
    const l = lobby(countries(large29));
    const mp = facetOf("manpower");
    const deficit = { ...row(l, "SCO"), netManpower: -765, manpower: 0 };
    expect(classify(deficit, mp, l)).toBe(-3);
    expect(cellText(deficit, mp, l)).toBe("−765k");
    expect(l.rows.every((x) => classify(x, mp, l)! <= 0)).toBe(true);
  });

  it("reads inflation on the game's anchors: none is unremarkable", () => {
    const l = lobby(countries(large29));
    const infl = facetOf("inflation");
    const at = (inflation: number) => classify({ ...l.rows[0], inflation }, infl, l);
    expect([0, 5, 12, 25].map(at)).toEqual([0, -1, -2, -3]);
  });

  it("measures savings against at least the median income: Hungary's hoard is not +3", () => {
    // Hungary has 1.2 income and 54k in the treasury
    const l = lobby(countries(late16));
    expect(row(l, "HUN").income).toBeLessThan(2);
    expect(cls(l, "HUN", "treasury")).toBe(2);
  });
});

describe("sort and rank", () => {
  it("agrees with the classes in every facet that prints its score", () => {
    const l = lobby(countries(large29));
    for (const f of GRID_FACETS.filter((x) => !x.order)) {
      const classes = sortRows(l, f, "best")
        .map((x) => classify(x, f, l))
        .filter((x) => x !== null);
      expect(classes, f.key).toEqual(classes.toSorted((a, b) => b - a));
    }
  });

  it("sorts every column by the number it prints", () => {
    // "9.7k", "−765k", "92%", "+3": the cell's own number
    const printed = (text: string) => {
      const m = text.replace("−", "-").match(/^([-+]?[\d.]+)([kM%]?)/);
      if (!m) return null;
      return Number(m[1]) * ({ k: 1e3, M: 1e6, "%": 0.01 }[m[2]] ?? 1);
    };
    for (const fixture of [typical9, large29, late16, duel2]) {
      const l = lobby(countries(fixture));
      for (const f of GRID_FACETS) {
        const values = sortRows(l, f, "best")
          .map((x) => printed(cellText(x, f, l)))
          .filter((x) => x !== null);
        const best = (a: number, b: number) => (f.better === "higher" ? b - a : a - b);
        expect(values, f.key).toEqual(values.toSorted(best));
      }
    }
  });

  it("sorts treasury by ducats while months of income set its color", () => {
    // Cologne holds about 67 months of income, Portugal about 19
    const l = lobby(countries(large29));
    const treasury = facetOf("treasury");
    const order = sortRows(l, treasury, "best").map((x) => x.tag);
    expect(order.indexOf("POR")).toBeLessThan(order.indexOf("KOL"));
    expect(cls(l, "KOL", "treasury")!).toBeGreaterThan(cls(l, "POR", "treasury")!);
  });

  it("sorts manpower deficits by the men owed, as they print", () => {
    // A small nation 10k short of 20k max reads as a larger share than 11k short of 100k
    const deficits = { SCO: [-10, 20], NAP: [-11, 100] } as Record<string, [number, number]>;
    const l = lobby(
      countries(large29).map((c) =>
        c.tag in deficits
          ? { ...c, manpower: 0, netManpower: deficits[c.tag][0], maxManpower: deficits[c.tag][1] }
          : c,
      ),
    );
    const mp = facetOf("manpower");
    const owed = sortRows(l, mp, "best")
      .filter((x) => x.netManpower < 0)
      .map((x) => cellText(x, mp, l));
    expect(owed).toEqual(["−10k", "−11k"]);
  });

  it("shares a rank between ties", () => {
    const l = lobby(countries(large29));
    const tech = facetOf("tech");
    const nineteen = l.rows.filter((x) => x.technology.mil === 19);
    expect(nineteen.length).toBeGreaterThan(1);
    expect(nineteen.map((x) => rank(x, tech, l))).toEqual(
      nineteen.map(() => ({ rank: 1, of: 29, tied: true })),
    );
  });
});

describe("standouts", () => {
  it("names Scotland's troubles and strengths against the median", () => {
    const l = lobby(countries(large29));
    const s = standouts(row(l, "SCO"), l, facetOf("income"));
    expect(chips(s.bad)).toEqual(["Morale", "Prof.", "General"]);
    expect(chips(s.good)).toEqual(["Mil tech", "Disc."]);
    // The lens is not a chip
    expect(chips(standouts(row(l, "SCO"), l, facetOf("morale")).bad)).toEqual(["Prof.", "General"]);
  });

  it("never hides an alarm behind more: Cebu's stability −3 shows", () => {
    const l = lobby(countries(late16));
    const s = standouts(row(l, "CEB"), l, facetOf("income"));
    expect(chips(s.bad)).toEqual(["Manpower", "Stab.", "Treasury", "Army"]);
    expect(chips(s.restBad)).toEqual(["Morale", "Disc."]);
    expect(chips(s.good)).toEqual(["Navy"]);
  });

  it("reads every step from a pinned nation: the Papal State's army against Austria", () => {
    const l = lobby(countries(duel2), "HAB");
    const s = standouts(row(l, "PAP"), l, facetOf("income"));
    expect(chips(s.bad)).toEqual(["Disc.", "Army"]);
    expect(chips(s.good)).toEqual(["General", "Navy"]);
    // Against the median of eight, an army ×0.5 is one step: no chip
    const median = lobby(countries(duel2));
    expect(chips(standouts(row(median, "PAP"), median, facetOf("income")).bad)).not.toContain(
      "Army",
    );
    // In a lobby of three, one step is a chip too
    const few = lobby(countries(duel2).filter((x) => ["HAB", "PAP", "POR"].includes(x.tag)));
    expect(cls(few, "HAB", "army")).toBe(1);
    expect(chips(standouts(row(few, "HAB"), few, facetOf("income")).good)).toContain("Army");
  });

  it("keeps a pinned nation's own alarms, and its relative facets go quiet", () => {
    const l = lobby(countries(late16), "CEB");
    const s = standouts(row(l, "CEB"), l, facetOf("income"));
    expect(chips([...s.bad, ...s.restBad])).toEqual(["Manpower", "Stab.", "Treasury"]);
    expect(s.good).toEqual([]);
  });
});

it("measures a facet the pinned nation lacks against the median", () => {
  // The Ottomans, pinned, have no professionalism
  const rows = countries(typical9);
  rows[0] = { ...rows[0], professionalism: undefined };
  const [median, pinned] = [lobby(rows), lobby(rows, "TUR")];
  const prof = facetOf("professionalism");
  expect(reference(pinned, prof)).toEqual({
    value: median.medians.get("professionalism"),
    pinned: false,
  });
  expect(rows.map((x) => classify(x, prof, pinned))).toEqual(
    rows.map((x) => classify(x, prof, median)),
  );
  expect(reference(pinned, facetOf("income")).pinned).toBe(true);
});

it("a pinned nation without an army is measured by the median army", () => {
  const rows = countries(late16);
  const tag = rows[0].tag;
  rows[0] = { ...rows[0], army: 0 };
  const army = facetOf("army");
  const [median, pinned] = [lobby(rows), lobby(rows, tag)];
  expect(reference(pinned, army)).toEqual(reference(median, army));
  expect(rows.map((x) => classify(x, army, pinned))).toEqual(
    rows.map((x) => classify(x, army, median)),
  );
});
