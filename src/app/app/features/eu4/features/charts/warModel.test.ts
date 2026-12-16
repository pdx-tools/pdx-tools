import { describe, expect, it } from "vitest";
import { expandLosses } from "../../utils/losses";
import type { BattleInfo, WarInfo } from "../../worker/module";
import { frontColumns, frontLayout, frontMarks, warModel } from "./warModel";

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
  frontLayout(warModel(war, from), expanded).rows.flatMap((x) =>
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

const duel = (extra: Partial<WarInfo>) =>
  frontLayout(warModel(war([member("A", 1)], [member("D", 1)], extra)), closed);
const fall = (provinceId: number, date = "1521-01-01") => ({
  date,
  provinceId,
  name: "",
  takenBy: country("A"),
  takenFrom: country("D"),
});

describe("frontLayout", () => {
  const land = battle(1, true, false);
  const sea = battle(2, false, true);
  const kinds = (layout: ReturnType<typeof duel>) => layout.rows.map((x) => x.kind);

  it("counts battles too few to chart beside the halves", () => {
    const layout = duel({ battles: [land, sea] });
    expect(layout).toMatchObject({ chart: false, gutter: ["land", "sea"] });
    expect(kinds(layout)).toEqual(["head", "half", "front", "half"]);
  });

  it("charts enough naval battles in a sea band outside each half", () => {
    const layout = duel({ battles: [land, sea, sea, sea] });
    expect(layout).toMatchObject({ chart: true, gutter: ["land"] });
    expect(kinds(layout)).toEqual(["head", "sea", "half", "front", "half", "sea"]);
  });

  it("charts a duel's forts without battles", () => {
    expect(duel({}).chart).toBe(false);
    expect(duel({ fortFalls: [fall(1)] }).chart).toBe(true);
  });
});

describe("frontMarks", () => {
  it("makes one mark of a row's forts taken on a day, and of a day's battles", () => {
    const fought = (location: number, date: string) => ({ ...battle(location, true, false), date });
    const marks = frontMarks(
      duel({
        fortFalls: [fall(1), fall(2), fall(3, "1522-01-01")],
        battles: [fought(4, "1521-01-01"), fought(5, "1521-01-01"), fought(6, "1523-01-01")],
      }),
    );
    expect(marks.forts.map((x) => x.falls.map((fall) => fall.provinceId))).toEqual([[1, 2], [3]]);
    expect(marks.land.map((day) => day.map((x) => x.location))).toEqual([[4, 5], [6]]);
    // A lone member's lane runs where its forts sit
    expect(marks.lanes.map((x) => x.member.country.tag)).toEqual(["A", "D"]);
    expect(marks.lanes[0].y).toBe(marks.forts[0].y);
  });
});
