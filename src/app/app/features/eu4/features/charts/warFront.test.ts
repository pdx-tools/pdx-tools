import { describe, expect, it } from "vitest";
import { expandLosses } from "../../utils/losses";
import type { BattleInfo, WarInfo } from "../../worker/module";
import { frontColumns, frontRows, warCamps } from "./warFront";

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
    exited: undefined,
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
    winnerAlliance: 0,
    loserAlliance: 0,
    losses: 200,
    forces: 20_000,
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

const tags = (rows: ReturnType<typeof warCamps>["attackers"]["rows"]) =>
  rows.map((x) => (x.kind === "member" ? x.member.country.tag : x.kind));

describe("warCamps", () => {
  // The leader, first in the side, has the smallest share of ten members
  const shares = [0.01, 0.2, 0.15, 0.14, 0.13, 0.12, 0.11, 0.1, 0.03, 0.01];
  const big = shares.map((x, i) => member(`A${i}`, x, 1000 * (i + 1), i));
  const coalition = war(big, [member("D", 1)]);

  it("caps a camp at the top members and its leader, then the others", () => {
    const { attackers } = warCamps(coalition, { attackers: false, defenders: false });
    expect(tags(attackers.rows)).toEqual(["A1", "A2", "A3", "A4", "A5", "A6", "A0", "others"]);
    const others = attackers.rows.at(-1);
    expect(others?.kind === "others" && others.members.map((x) => x.country.tag)).toEqual([
      "A7",
      "A8",
      "A9",
    ]);
    // The others' figures complete the camp's
    expect(others?.kind === "others" && others.figures.battle).toBe(8000 + 9000 + 10000);

    const open = warCamps(coalition, { attackers: true, defenders: false }).attackers;
    expect(tags(open.rows)).toEqual([...open.members.map((x) => x.country.tag), "collapse"]);
    expect(open.members).toHaveLength(10);
  });

  it("orders equal shares by men lost, then by ships lost", () => {
    const tied = war(
      [member("P", 0, 100, 0), member("Q", 0, 500, 0), member("R", 0, 100, 3)],
      [member("D", 1)],
    );
    const { attackers } = warCamps(tied, { attackers: false, defenders: false });
    expect(attackers.members.map((x) => x.country.tag)).toEqual(["Q", "R", "P"]);
  });

  it("makes a lone member the camp", () => {
    const { defenders } = warCamps(coalition, { attackers: false, defenders: false });
    expect(defenders.single?.country.tag).toBe("D");
    expect(defenders.rows).toEqual([]);
  });

  it("counts battles won on land and at sea apart", () => {
    const battles = [battle(1, true, false), battle(2, false, false), battle(3, true, true)];
    const { attackers, defenders, navalBattles } = warCamps(
      war(big, [member("D", 1)], { battles }),
      {
        attackers: false,
        defenders: false,
      },
    );
    expect(navalBattles.map((x) => x.location)).toEqual([3]);
    expect(attackers.landWon.map((x) => x.location)).toEqual([1]);
    expect(attackers.seaWon.map((x) => x.location)).toEqual([3]);
    expect(defenders.landWon.map((x) => x.location)).toEqual([2]);
  });
});

describe("frontColumns", () => {
  it("shows only the columns that someone has a figure in", () => {
    const camps = warCamps(war([member("A", 1, 10)], [member("D", 1)]), {
      attackers: false,
      defenders: false,
    });
    // Two members are all 100% of their sides
    expect(frontColumns([camps.attackers, camps.defenders])).toEqual(["battle"]);
  });
});

describe("frontRows", () => {
  const camps = warCamps(war([member("A", 0.6), member("B", 0.4)], [member("D", 1)]), {
    attackers: false,
    defenders: false,
  });
  const kinds = (layout: ReturnType<typeof frontRows>) => layout.rows.map((x) => x.kind);

  it("puts each camp's sea band outside its land half", () => {
    const layout = frontRows(camps.attackers, camps.defenders, {
      land: true,
      sea: true,
      gutterLines: 2,
    });
    expect(kinds(layout)).toEqual(["head", "camp", "camp", "sea", "half", "front", "half", "sea"]);
  });

  it("grows a half without a chart to fit its gutter lines", () => {
    const { rows } = frontRows(camps.attackers, camps.defenders, {
      land: false,
      sea: false,
      gutterLines: 2,
    });
    expect(rows.find((x) => x.kind === "half")?.h).toBe(78);
  });
});
