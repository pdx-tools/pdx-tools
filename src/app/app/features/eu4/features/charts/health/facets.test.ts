import { describe, expect, it } from "vitest";
import type { CountryHealth } from "@/wasm/wasm_eu4";
import {
  DASH,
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
function country(fixture: Fixture[number]): CountryHealth {
  const [
    tag,
    name,
    income,
    treasury,
    development,
    army,
    netManpower,
    maxManpower,
    morale,
    discipline,
    professionalism,
    general,
    warships,
    tech,
    ideas,
    stability,
  ] = fixture;
  return {
    tag,
    name,
    // The fixture predates the score: development stands in
    greatPowerScore: development,
    income,
    treasury,
    loans: 0,
    monthlyIncome: income,
    monthlyBalance: 0,
    development,
    inflation: 0,
    corruption: 0,
    army,
    manpower: Math.max(0, netManpower),
    netManpower,
    maxManpower,
    landMorale: { total: morale },
    discipline: { total: discipline },
    infantryCombatAbility: { total: 0 },
    cavalryCombatAbility: { total: 0 },
    artilleryCombatAbility: { total: 0 },
    landForceLimit: undefined,
    professionalism,
    armyTradition: 50,
    bestGeneral:
      general == null ? undefined : { name: "", fire: general, shock: 0, maneuver: 0, siege: 0 },
    regiments: { infantry: 0, cavalry: 0, artillery: 0, mercenary: 0 },
    ships: { heavy: warships, light: 0, galley: 0, transport: 0 },
    navalMorale: undefined,
    navyTradition: 50,
    bestAdmiral: undefined,
    technology: { adm: tech, dip: tech, mil: tech },
    ideasUnlocked: ideas,
    stability,
    warExhaustion: 0,
    overextension: 0,
    wars: [],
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
    rows[0] = { ...rows[0], army: 0, ships: { heavy: 0, light: 0, galley: 0, transport: 3 } };
    const l = lobby(rows);
    expect(cls(l, "TUR", "army")).toBe(-3);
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

  it("reads inflation and corruption on fixed anchors: none is unremarkable", () => {
    const l = lobby(countries(large29));
    const at = (key: "inflation" | "corruption") => (x: number) =>
      classify({ ...l.rows[0], [key]: x }, facetOf(key), l);
    expect([0, 5, 12, 25].map(at("inflation"))).toEqual([0, -1, -2, -3]);
    expect([0, 2, 3, 10].map(at("corruption"))).toEqual([0, -1, -2, -3]);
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

  it("sorts and ranks every column by the number it prints, either way", () => {
    // "9.7k", "−765k", "92%", "+3": the cell's own number
    const printed = (text: string) => {
      const m = text.replace("−", "-").match(/^([-+]?[\d.]+)([kM%]?)/);
      if (!m) return null;
      return Number(m[1]) * ({ k: 1e3, M: 1e6, "%": 0.01 }[m[2]] ?? 1);
    };
    for (const fixture of [typical9, large29, late16, duel2]) {
      const l = lobby(countries(fixture));
      for (const f of GRID_FACETS) {
        const better = (a: number, b: number) => (f.better === "higher" ? b - a : a - b);
        for (const dir of ["best", "trouble"] as const) {
          const sorted = sortRows(l, f, dir).filter((x) => f.score(x, l) !== null);
          const values = sorted.map((x) => printed(cellText(x, f, l))!);
          const order = dir === "best" ? better : (a: number, b: number) => better(b, a);
          expect(values, `${f.key} ${dir}`).toEqual(values.toSorted(order));
        }
        // Rows that print alike share a rank, and the next rank skips past them
        const texts = sortRows(l, f, "best").map((x) => cellText(x, f, l));
        const ranks = sortRows(l, f, "best").map((x) => rank(x, f, l)?.rank);
        const expected = texts.map((t) => (t === DASH ? undefined : texts.indexOf(t) + 1));
        expect(ranks, f.key).toEqual(expected);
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

  it("measures from a pinned nation, needing the same steps as from the median", () => {
    // The Papal State's army is half Austria's: one step, no chip, as against the median
    const l = lobby(countries(duel2), "HAB");
    expect(cls(l, "PAP", "army")).toBe(-1);
    const pap = standouts(row(l, "PAP"), l, facetOf("greatPower"));
    expect(chips(pap.bad)).not.toContain("Army");
    // Discipline counts at one step, whatever the reference
    expect(chips(pap.bad)).toContain("Disc.");
    // In a lobby of three, one step is a chip too
    const few = lobby(countries(duel2).filter((x) => ["HAB", "PAP", "POR"].includes(x.tag)));
    expect(cls(few, "HAB", "army")).toBe(1);
    expect(chips(standouts(row(few, "HAB"), few, facetOf("greatPower")).good)).toContain("Army");
  });

  it("keeps a pinned nation's own alarms, and its relative facets go quiet", () => {
    const l = lobby(countries(late16), "CEB");
    const s = standouts(row(l, "CEB"), l, facetOf("income"));
    expect(chips([...s.bad, ...s.restBad])).toEqual(["Manpower", "Stab.", "Treasury"]);
    expect(s.good).toEqual([]);
  });

  it("weighs a deficit against all the income it is drawn from: an overlord's tribute counts", () => {
    const l = lobby(countries(late16));
    const overlord = { ...l.rows[0], income: 5, monthlyIncome: 25, monthlyBalance: -2 };
    const balance = facetOf("balance");
    expect(classify(overlord, balance, l)).toBe(0);
    expect(classify({ ...overlord, monthlyIncome: 5 }, balance, l)).toBe(-2);
  });

  it("chips infantry 20 points of combat ability off, and leaves cavalry to the grid", () => {
    const rows = countries(typical9);
    const ability = { total: 20 };
    rows[0] = { ...rows[0], infantryCombatAbility: ability, cavalryCombatAbility: ability };
    const l = lobby(rows);
    const tag = rows[0].tag;
    expect(cls(l, tag, "infantryCombatAbility")).toBe(2);
    expect(cls(l, tag, "cavalryCombatAbility")).toBe(2);
    const { good, restGood } = standouts(row(l, tag), l, facetOf("greatPower"));
    const strengths = chips([...good, ...restGood]);
    expect(strengths).toContain("Inf. CA");
    expect(strengths).not.toContain("Cav. CA");
  });

  it("alarms over the force limit only where every possible limit is exceeded", () => {
    const l = lobby(countries(typical9));
    const at = (landForceLimit: CountryHealth["landForceLimit"]) => {
      const regiments = { infantry: 80, cavalry: 10, artillery: 30, mercenary: 10 };
      return classify({ ...l.rows[0], regiments, landForceLimit }, facetOf("forceLimit"), l);
    };
    expect(at({ total: 130 })).toBe(0);
    expect(at({ total: 100 })).toBe(-2);
    expect(at({ total: 100, range: [100, 130] })).toBe(0);
  });

  it("counts a step that the save's 32-bit floats fall just short of", () => {
    const l = lobby(countries(typical9).map((x) => ({ ...x, professionalism: Math.fround(0.4) })));
    const prof = { ...l.rows[0], professionalism: Math.fround(0.7) };
    expect(classify(prof, facetOf("professionalism"), l)).toBe(2);
  });

  it("queues slow troubles behind the alarms: inflation and corruption share the cap", () => {
    // Pinned, Cebu's relative facets go quiet: only the anchored ones speak
    const l = lobby(countries(late16), "CEB");
    const cebu = { ...row(l, "CEB"), inflation: 12.4, corruption: 4 };
    const s = standouts(cebu, l, facetOf("greatPower"));
    expect(chips(s.bad)).toEqual(["Manpower", "Stab.", "Treasury", "Infl."]);
    expect(chips(s.restBad)).toEqual(["Corr."]);
    expect(cellText(cebu, facetOf("inflation"), l, true)).toBe("12%");
  });
});

it("measures a facet the pinned nation lacks against the median", () => {
  // The Ottomans, pinned, have no general
  const rows = countries(typical9);
  rows[0] = { ...rows[0], bestGeneral: undefined };
  const [median, pinned] = [lobby(rows), lobby(rows, "TUR")];
  const general = facetOf("general");
  expect(reference(pinned, general)).toEqual({
    value: median.medians.get("general"),
    pinned: false,
  });
  expect(rows.map((x) => classify(x, general, pinned))).toEqual(
    rows.map((x) => classify(x, general, median)),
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
