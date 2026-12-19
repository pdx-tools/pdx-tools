import { describe, expect, it } from "vitest";
import { expandLosses } from "../../utils/losses";
import type { FrontFocus } from "./warModel";
import type { BattleInfo, WarInfo } from "../../worker/module";
import {
  RMIN,
  axisLabels,
  axisStep,
  eventMark,
  pyrrhic,
  frontColumns,
  frontLayout,
  frontMarks,
  packSwarm,
  noFocus,
  pickMark,
  sameMark,
  select,
  shown,
  sideName,
  snapDay,
  swarm,
  warEvents,
  warModel,
} from "./warModel";

const country = (tag: string) => ({ tag, name: tag });

/** A member with the share of its side, and men lost in battle and ships sunk */
function member(tag: string, participation: number, men = 0, ships = 0) {
  const losses = Array<number>(21).fill(0);
  losses[0] = men;
  losses[9] = ships;
  return {
    country: country(tag),
    participation: participation * 100,
    participationPercent: participation,
    losses: expandLosses(losses),
    joined: "1520-01-01",
    exited: undefined as string | undefined,
  };
}

function battle(location: number, attackerWon: boolean, naval: boolean): BattleInfo {
  const side = (tag: string) => ({
    infantry: naval ? 0 : 10_000,
    cavalry: 0,
    artillery: 0,
    heavy_ship: naval ? 10 : 0,
    light_ship: 0,
    galley: 0,
    transport: 0,
    losses: 100,
    country: country(tag),
    commander: undefined,
    commander_stats: undefined,
  });
  return {
    name: "",
    date: "1521-01-01",
    location,
    attackerWon,
    attacker: side("ATT"),
    defender: side("DEF"),
  };
}

function war(
  attackers: ReturnType<typeof member>[],
  defenders: ReturnType<typeof member>[],
  extra: Partial<WarInfo> = {},
) {
  return {
    name: "War",
    startDate: "1520-01-01",
    endDate: "1525-01-01",
    days: 1827,
    battles: [],
    fortFalls: [],
    provinceChanges: [],
    outcome: "AttackerWon",
    attackers: { original: attackers[0].country, members: attackers },
    defenders: { original: defenders[0].country, members: defenders },
    ...extra,
  } as WarInfo;
}

const closed = { attackers: false, defenders: false };

/** The attacking camp's rows, by member tag or by kind */
const attackerRows = (war: WarInfo, expanded = closed, from?: string) =>
  frontLayout(warModel(war, from), expanded, 500).rows.flatMap((x) =>
    x.kind === "camp" && x.camp.attacking ? [x.row] : [],
  );
const tags = (rows: ReturnType<typeof attackerRows>) =>
  rows.map((x) => (x.kind === "member" ? x.member.country.tag : x.kind));

describe("warModel", () => {
  // The leader, first in the side, has the smallest share of ten members
  const shares = [0.01, 0.2, 0.15, 0.14, 0.13, 0.12, 0.11, 0.1, 0.03, 0.01];
  const big = shares.map((x, i) => member(`A${i}`, x, 1000 * (i + 1), i));
  const coalition = war(big, [member("D", 1)]);

  it("keeps the country a report was opened from in sight beside its leader", () => {
    expect(tags(attackerRows(coalition, closed, "A8"))).toEqual([
      "A1",
      "A2",
      "A3",
      "A4",
      "A5",
      "A8",
      "A0",
      "others",
    ]);
  });

  it("caps a camp at the top members and its leader, then the others", () => {
    const rows = attackerRows(coalition);
    expect(tags(rows)).toEqual(["A1", "A2", "A3", "A4", "A5", "A6", "A0", "others"]);
    const others = rows.at(-1);
    expect(others?.kind === "others" && others.members.map((x) => x.country.tag)).toEqual([
      "A7",
      "A8",
      "A9",
    ]);
    // The others' figures complete the camp's
    expect(others?.kind === "others" && others.figures.battle).toBe(8000 + 9000 + 10000);

    const open = attackerRows(coalition, { attackers: true, defenders: false });
    const all = ["A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "A9", "A0"];
    expect(tags(open)).toEqual([...all, "collapse"]);
  });

  it("orders equal shares by men lost, ships lost, forts taken, then provinces", () => {
    const change = (to: string, from: string) => ({
      province_id: 1,
      name: "",
      from: country(from),
      to: country(to),
      development: 0,
    });
    const fall = (by: string) => ({ takenBy: country(by) });
    const tied = war(
      [
        member("P", 0, 100, 0),
        member("Q", 0, 500, 0),
        member("R", 0, 100, 3),
        member("S", 0),
        member("T", 0),
        member("U", 0),
      ],
      [member("D", 1)],
      {
        fortFalls: [fall("T")],
        provinceChanges: [change("D", "U"), change("D", "U"), change("S", "D")],
      } as Partial<WarInfo>,
    );
    const { attackers } = warModel(tied);
    expect(attackers.members.map((x) => x.country.tag)).toEqual(["Q", "R", "P", "T", "U", "S"]);
  });

  it("has left a war those whose peace came before its end, or before the save if ongoing", () => {
    const exits = (endDate: string | undefined) => {
      const at = (tag: string, exited?: string) => ({ ...member(tag, 0), exited });
      const members = [at("A", undefined), at("B", "1525-01-01"), at("C", "1523-03-01")];
      // An ongoing war ends at the save, five years of the game's calendar on
      const { attackers } = warModel(war(members, [member("D", 1)], { endDate, days: 1825 }));
      return attackers.members.filter((x) => x.left).map((x) => x.country.tag);
    };
    // Those still in the war at its end, or at the save, exit on that day
    expect(exits("1525-01-01")).toEqual(["C"]);
    expect(exits(undefined)).toEqual(["C"]);
  });

  it("names a side by its war leader, a plural name without another s", () => {
    const model = warModel(war([member("Austria", 1)], [member("Marathas", 1)]));
    expect([sideName(model, true), sideName(model, false)]).toEqual([
      "Austria's side",
      "Marathas' side",
    ]);
  });

  it("counts battles won on land and at sea apart", () => {
    const battles = [battle(1, true, false), battle(2, false, false), battle(3, true, true)];
    const { attackers, defenders, navalBattles } = warModel(
      war(big, [member("D", 1)], { battles }),
    );
    expect(navalBattles.map((x) => x.location)).toEqual([3]);
    expect(attackers.landWon.map((x) => x.location)).toEqual([1]);
    expect(attackers.seaWon.map((x) => x.location)).toEqual([3]);
    expect(defenders.landWon.map((x) => x.location)).toEqual([2]);
  });
});

describe("frontColumns", () => {
  it("shows only the columns that someone has a figure in", () => {
    const camps = warModel(war([member("A", 1, 10)], [member("D", 1)]));
    // Two members are all 100% of their sides
    expect(frontColumns([camps.attackers, camps.defenders])).toEqual(["battle"]);
  });
});

/** A land battle on a day, with each side's men lost */
const fought = (date: string, attackerWon: boolean, lost: [number, number] = [100, 100]) => {
  const x = battle(0, attackerWon, false);
  return {
    ...x,
    date,
    attacker: { ...x.attacker, losses: lost[0] },
    defender: { ...x.defender, losses: lost[1] },
  };
};

const duel = (extra: Partial<WarInfo>, width = 500) =>
  frontLayout(warModel(war([member("A", 1)], [member("D", 1)], extra)), closed, width);
const fall = (provinceId: number, date = "1521-01-01") => ({
  date,
  provinceId,
  name: "",
  takenBy: country("A"),
  takenFrom: country("D"),
  retaken: false,
});

describe("axis", () => {
  // 455 game days across 1600's leap day, at a pixel each: a battle, two
  // forts that fall close together and the peace
  const layout = duel(
    {
      startDate: "1599-12-01",
      endDate: "1601-03-01",
      battles: [fought("1600-03-01", true)],
      fortFalls: [fall(1, "1600-06-19"), fall(2, "1600-06-22")],
    },
    471,
  );
  const events = warEvents(layout.model);
  const marks = frontMarks(layout);

  it("stops at the war's days with an event, counted in the game's calendar", () => {
    expect(events.map((x) => x.day)).toEqual([90, 200, 203, 455]);
    expect(events.map((x) => x.peace)).toEqual([false, false, false, true]);
  });

  it("snaps to an event within 6px, else to the day under the pointer, within the war", () => {
    const x = layout.dayX(90);
    const { x0, x1 } = layout.plot;
    expect([x + 6, x + 7, x0 - 6, x1 + 9].map((x) => snapDay(x, events, layout))).toEqual([
      90, 97, 0, 455,
    ]);
  });

  it("steps through events and past the peace to the save's day, Shift a day", () => {
    const save = 600;
    const step = (key: string, from: number, shift = false) =>
      axisStep(key, shift, from, events, { span: layout.span, save });
    expect([step("ArrowRight", 0), step("ArrowRight", 90), step("ArrowLeft", 200)]).toEqual([
      90, 200, 90,
    ]);
    // Past the ends, the arrows stay, and other keys aren't the axis's
    expect([step("ArrowRight", 455), step("ArrowRight", save), step("ArrowLeft", save)]).toEqual([
      save,
      save,
      455,
    ]);
    expect([step("ArrowRight", -30), step("ArrowLeft", -30), step("Tab", 0)]).toEqual([
      90,
      -30,
      null,
    ]);
    expect([step("ArrowLeft", 200, true), step("ArrowRight", 455, true)]).toEqual([199, 455]);
    expect(step("ArrowLeft", save, true)).toBe(454);
    // End is the last front, the day before the peace
    expect([step("Home", 200), step("End", 0)]).toEqual([0, 454]);
    // A war still going ends at the save's day
    const ongoing = duel({ endDate: undefined, days: 100 });
    const still = warEvents(ongoing.model);
    expect(axisStep("End", false, 0, still, { span: ongoing.span, save: 100 })).toBe(100);
  });

  it("marks a day's battle, or its forts alone on their lane, and nothing on other days", () => {
    const mark = (day: number) => eventMark(events, marks, day);
    expect(mark(90)).toEqual({ kind: "land", battle: layout.model.landBattles[0] });
    // The forts are one mark on the chart
    expect(marks.forts).toHaveLength(1);
    const [, second] = layout.model.war.fortFalls;
    expect(mark(203)).toEqual({ kind: "forts", lane: marks.forts[0].lane, falls: [second] });
    expect([mark(455), mark(91), mark(-5)]).toEqual([null, null, null]);
    // A day of naval battles alone is their tick's, with only that day's
    const sea = duel({
      battles: [battle(0, true, true), { ...battle(1, true, true), date: "1521-01-02" }],
    });
    expect(frontMarks(sea).sea).toHaveLength(1);
    expect(eventMark(warEvents(sea.model), frontMarks(sea), 365)).toEqual({
      kind: "sea",
      battles: [sea.model.navalBattles[0]],
    });
    // A member's lane over its camp's, which has every member's forts
    const coalition = frontLayout(
      warModel(
        war([member("A", 0.5), member("B", 0.5)], [member("D", 1)], { fortFalls: [fall(1)] }),
      ),
      closed,
      500,
    );
    const lane = eventMark(warEvents(coalition.model), frontMarks(coalition), 365);
    expect(lane?.kind === "forts" && lane.lane).toBe("A");
  });
});

describe("packSwarm", () => {
  it("packs circles clear of each other without moving them along the axis", () => {
    const items = Array.from({ length: 30 }, (_, i) => ({ x: i % 10, r: 2 + (i % 4) }));
    const d = packSwarm(items);
    for (const [i, a] of items.entries()) {
      expect(d[i]).toBeGreaterThanOrEqual(a.r + 1);
      for (const [j, b] of items.entries()) {
        if (j <= i) continue;
        expect(Math.hypot(a.x - b.x, d[i] - d[j])).toBeGreaterThanOrEqual(a.r + b.r);
      }
    }
    // Circles far apart all sit by the axis
    expect(
      packSwarm([
        { x: 0, r: 3 },
        { x: 50, r: 5 },
      ]),
    ).toEqual([4, 6]);
  });
});

describe("swarm", () => {
  /** Pixels a day */
  const scale = (px: number) => (date: string) => (Date.parse(date) / 86_400_000) * px;
  const X = scale(1);

  it("grows a sparse swarm's circles, and shrinks a dense one's to fit its half", () => {
    const sparse = swarm([fought("1521-01-01", true), fought("1522-01-01", false)], X);
    expect(sparse.rmax).toBe(12);

    // A battle a day for four weeks, all as large
    const month = Array.from({ length: 28 }, (_, i) =>
      fought(`1521-02-${String(i + 1).padStart(2, "0")}`, true),
    );
    const fits = swarm(month, scale(4));
    expect(fits.rmax).toBeGreaterThan(6);
    expect(fits.rmax).toBeLessThan(9);
    expect(fits.depth.attacking).toBeLessThanOrEqual(59);
    expect(fits.depth.defending).toBe(0);
    // Narrower, the circles stop shrinking and the half grows past 60px
    const dense = swarm(month, scale(3));
    expect(dense.rmax).toBe(6);
    expect(dense.depth.attacking).toBeGreaterThan(60);
  });

  it("draws a battle's area as its men lost, down to a floor", () => {
    const big = fought("1521-01-01", true, [3000, 1000]);
    const quarter = fought("1521-07-01", true, [500, 500]);
    const small = fought("1522-01-01", true, [10, 10]);
    const { circles, rmax } = swarm([big, quarter, small], X);
    expect(circles.map((x) => x.r)).toEqual([rmax, rmax / 2, RMIN]);
  });
});

describe("pyrrhic", () => {
  // Each side fields 10,000 men
  it("is a win that cost the victor far more than the side it beat, and much of its army", () => {
    expect(pyrrhic(fought("1521-01-01", true, [3000, 1000]))).toBe(true);
    expect(pyrrhic(fought("1521-01-01", false, [1000, 3000]))).toBe(true);
    // A win that cost a little more
    expect(pyrrhic(fought("1521-01-01", true, [3000, 2500]))).toBe(false);
    // Twice the loser's dead, but a fifth of the victor's army
    expect(pyrrhic(fought("1521-01-01", true, [2000, 1000]))).toBe(false);
  });
});

describe("frontLayout", () => {
  const kinds = (layout: ReturnType<typeof duel>) => layout.rows.map((x) => x.kind);

  it("puts each camp's totals between its members and its half", () => {
    const layout = duel({ battles: [fought("1521-01-01", true)] });
    expect(kinds(layout)).toEqual(["head", "total", "half", "front", "half", "total"]);
    expect(layout.gutter).toEqual({ attacking: ["land"], defending: ["land"] });
  });

  it("lines up wins at sea nearest the axis, for a camp that has any", () => {
    const layout = duel({ battles: [fought("1521-01-01", true), battle(2, true, true)] });
    expect(layout.gutter).toEqual({ attacking: ["land", "sea"], defending: ["land"] });
  });

  it("keeps room beside the defenders' half for a size key, which a few battles go without", () => {
    const won = (n: number) =>
      duel({ battles: Array.from({ length: n }, () => fought("1521-01-01", true)) }).halves
        .defending.h;
    expect([won(3), won(4)]).toEqual([30, 48]);
  });

  it("places days by the game's calendar, which has no 29 February, as the map does", () => {
    // 455 game days across 1600's leap day, at a pixel each
    const leap = duel({ startDate: "1599-12-01", endDate: "1601-03-01" }, 471);
    expect(["1600-02-28", "1600-03-01", "1601-03-01"].map(leap.X)).toEqual([97, 98, 463]);
  });

  it("charts a duel's forts without battles", () => {
    expect(duel({}).chart).toBe(false);
    expect(duel({ fortFalls: [fall(1)] }).chart).toBe(true);
  });
});

describe("frontMarks", () => {
  it("makes one mark of a lane's forts that fall close together", () => {
    // 500px over five years: a day is about a quarter of a pixel
    const layout = duel({
      fortFalls: [fall(1), fall(2, "1521-01-10"), fall(3, "1522-01-01")],
    });
    const marks = frontMarks(layout);
    expect(marks.forts.map((x) => x.falls.map((fall) => fall.provinceId))).toEqual([[1, 2], [3]]);
    // A lone member's lane runs on its camp's row, where its forts sit
    expect(marks.lanes.map((x) => x.member?.country.tag)).toEqual(["A", "D"]);
    expect(marks.lanes[0].y).toBe(marks.forts[0].y);
    expect(marks.forts[0].rug).toBe(false);
  });

  it("draws a naval tick as long as its wins, a lone one 4px", () => {
    const at = (date: string) => ({ ...battle(2, true, true), date });
    const ticks = (battles: BattleInfo[]) =>
      frontMarks(duel({ battles })).sea.map((x) => Math.abs(x.y1 - x.y0));
    expect(ticks([at("1521-01-01"), at("1522-01-01"), at("1522-01-02")])).toEqual([4, 8]);
    // Twelve at once fill the attackers' half of the axis, and a lone one keeps its share
    const twelve = Array.from({ length: 12 }, () => at("1522-01-01"));
    const [lone, many] = ticks([at("1521-01-01"), ...twelve]);
    expect(many).toBeLessThanOrEqual(13);
    expect(many / lone).toBeCloseTo(12);
  });
});

describe("pickMark", () => {
  const layout = duel({
    battles: [
      fought("1521-01-01", true),
      fought("1524-01-01", true),
      fought("1522-06-01", false),
      { ...battle(9, false, true), date: "1523-01-01" },
    ],
    fortFalls: [fall(1, "1523-01-01")],
  });
  const marks = frontMarks(layout);
  const [early, late] = marks.circles;
  const { halves, totals } = layout;
  const pick = (x: number, y: number) => {
    const mark = pickMark(layout, marks, x, y);
    return mark?.kind === "land" ? mark.battle.date : (mark?.kind ?? null);
  };

  it("picks a half's nearest battle anywhere in it", () => {
    expect(pick(early.x + 1, early.y)).toBe("1521-01-01");
    expect(pick(late.x - 30, halves.attacking.y + 1)).toBe("1524-01-01");
    // Under the other camp's battle, its own nearest
    expect(pick(early.x, halves.defending.y + 2)).toBe("1522-06-01");
  });

  it("picks forts in reach on their lane, and nothing far from them", () => {
    const fort = layout.X("1523-01-01");
    expect(pick(fort + 6, totals.attacking.y + 14)).toBe("forts");
    expect(pick(fort + 30, totals.attacking.y + 14)).toBeNull();
  });
});

describe("axisLabels", () => {
  const model = warModel(war([member("A", 1)], [member("D", 1)]));
  const measure = (text: string) => text.length * 7;
  const labels = (x1: number, m = model) =>
    axisLabels(m, { x0: 8, x1 }, measure).map((x) => x.text);
  const lasting = (startDate: string, endDate: string | undefined) =>
    warModel(war([member("A", 1)], [member("D", 1)], { startDate, endDate }));

  it("labels the war's ends first, then the years between that fit", () => {
    expect(labels(508)).toEqual(["1520", "1525", "1521", "1522", "1523", "1524"]);
    // Too narrow for the years between
    expect(labels(108)).toEqual(["1520", "1525"]);
    expect(labels(508, lasting("1520-01-01", undefined)).slice(0, 2)).toEqual(["1520", "now"]);
    // The year of the war's end is its end's label alone
    expect(
      labels(508, lasting("1520-01-01", "1525-09-01")).filter((x) => x === "1525"),
    ).toHaveLength(1);
  });

  it("counts the months of a war under two years, January by its year", () => {
    const short = labels(508, lasting("1520-03-01", "1521-08-01"));
    expect(short).toEqual(["Mar 1520", "Aug 1521", "Jul", "Sep", "Nov", "1521", "Mar", "May"]);
  });

  it("keeps labels 8px clear of each other", () => {
    const placed = axisLabels(model, { x0: 8, x1: 208 }, measure);
    const boxes = placed
      .map((x) => (x.align === "left" ? x.x : x.align === "right" ? x.x - 28 : x.x - 14))
      .toSorted((a, b) => a - b);
    for (const [i, left] of boxes.entries()) {
      if (i > 0) expect(left - (boxes[i - 1] + 28)).toBeGreaterThanOrEqual(8);
    }
  });
});

describe("select", () => {
  const [a, b] = [fought("1521-01-01", true), fought("1522-01-01", true)];
  const land = (battle: BattleInfo) => ({ mark: { kind: "land" as const, battle } });
  const showing = (x: FrontFocus) => {
    const held = shown(x)?.selection;
    return held && "mark" in held && held.mark.kind === "land" ? held.mark.battle : null;
  };

  it("shows the pointer's selection over the keyboard's, which comes back after", () => {
    const focused = select(noFocus, "focus", "table", land(a));
    const hovered = select(focused, "hover", "table", land(b));
    expect(showing(hovered)).toBe(b);
    expect(showing(select(hovered, "hover", "table", null))).toBe(a);
    // A view lets go of only what it holds: the chart's late let-go leaves the table's hover
    expect(showing(select(hovered, "hover", "chart", null))).toBe(b);
    // Selecting what's held changes nothing, so nothing renders again
    expect(select(focused, "focus", "table", land(a))).toBe(focused);
  });

  it("tells a member's forts from the same forts on its camp's lane", () => {
    const camp = war([member("A", 0.6), member("B", 0.4)], [member("D", 1)], {
      fortFalls: [fall(1)],
    });
    const layout = frontLayout(warModel(camp), closed, 500);
    const marks = frontMarks(layout);
    expect(marks.forts.map((x) => [x.lane, x.rug])).toEqual([
      ["A", false],
      ["total:attackers", true],
    ]);
    const [diamond, rug] = marks.forts.map((x) => pickMark(layout, marks, x.x, x.y)!);
    expect(sameMark(diamond, rug)).toBe(false);
    const held = select(noFocus, "hover", "chart", { mark: diamond });
    expect(select(held, "hover", "chart", { mark: rug })).not.toBe(held);
  });
});
