import type { FortFall, ProvinceConquer } from "@/wasm/wasm_eu4";
import type { BattleInfo, WarInfo, WarParticipant } from "../../worker/module";

/** A battle that no regiment fought in on the attacking side was fought at sea */
export const isNaval = (x: BattleInfo) =>
  x.attacker.infantry + x.attacker.cavalry + x.attacker.artillery === 0;

/** A member's part in the war, or the sum of several members' */
export type Figures = {
  participation: number;
  battle: number;
  attrition: number;
  ships: number;
  /** Forts and capitals taken in the fighting */
  forts: FortFall[];
  /** Provinces that changed owner at a peace */
  gained: ProvinceConquer[];
  ceded: ProvinceConquer[];
};

export type Member = WarParticipant & { leader: boolean; figures: Figures };

export type CampRow =
  | { kind: "member"; member: Member }
  | { kind: "others"; members: Member[]; figures: Figures }
  | { kind: "collapse" };

export type Camp = {
  attacking: boolean;
  /** Members by participation, then men lost, then ships lost */
  members: Member[];
  /** The member that is the camp, when it has no other */
  single: Member | null;
  rows: CampRow[];
  total: Figures;
  landWon: BattleInfo[];
  seaWon: BattleInfo[];
};

/** A camp shows this many rows at most, the last of them the others */
export const CAMP_ROWS = 8;

const sumFigures = (xs: Figures[]): Figures => ({
  participation: xs.reduce((acc, x) => acc + x.participation, 0),
  battle: xs.reduce((acc, x) => acc + x.battle, 0),
  attrition: xs.reduce((acc, x) => acc + x.attrition, 0),
  ships: xs.reduce((acc, x) => acc + x.ships, 0),
  forts: xs.flatMap((x) => x.forts),
  gained: xs.flatMap((x) => x.gained),
  ceded: xs.flatMap((x) => x.ceded),
});

/** The camp's rows: past the cap, the top members with the leader among them, then the others */
function campRows(members: Member[], expanded: boolean): CampRow[] {
  if (members.length <= 1) return [];
  const rows = members.map((member) => ({ kind: "member" as const, member }));
  if (members.length <= CAMP_ROWS) return rows;
  if (expanded) return [...rows, { kind: "collapse" }];
  let top = members.slice(0, CAMP_ROWS - 1);
  const leader = members.find((x) => x.leader);
  if (leader && !top.includes(leader)) top = [...members.slice(0, CAMP_ROWS - 2), leader];
  const rest = members.filter((x) => !top.includes(x));
  return [
    ...rows.filter((x) => top.includes(x.member)),
    { kind: "others", members: rest, figures: sumFigures(rest.map((x) => x.figures)) },
  ];
}

export function warCamps(war: WarInfo, expanded: { attackers: boolean; defenders: boolean }) {
  const landBattles = war.battles.filter((x) => !isNaval(x));
  const navalBattles = war.battles.filter(isNaval);
  const camp = (side: WarInfo["attackers"], attacking: boolean): Camp => {
    const members = side.members
      .map((x) => {
        const tag = x.country.tag;
        const figures: Figures = {
          participation: x.participationPercent,
          battle: x.losses.landTotalBattle,
          attrition: x.losses.landTotalAttrition,
          ships: x.losses.navyTotal,
          forts: war.fortFalls.filter((fall) => fall.takenBy.tag === tag),
          gained: war.provinceChanges.filter((change) => change.to.tag === tag),
          ceded: war.provinceChanges.filter((change) => change.from.tag === tag),
        };
        return { ...x, leader: tag === side.original.tag, figures };
      })
      .toSorted(
        (a, b) =>
          b.figures.participation - a.figures.participation ||
          b.figures.battle + b.figures.attrition - a.figures.battle - a.figures.attrition ||
          b.figures.ships - a.figures.ships,
      );
    const won = (x: BattleInfo) => x.attackerWon === attacking;
    return {
      attacking,
      members,
      single: members.length === 1 ? members[0] : null,
      rows: campRows(members, attacking ? expanded.attackers : expanded.defenders),
      total: sumFigures(members.map((x) => x.figures)),
      landWon: landBattles.filter(won),
      seaWon: navalBattles.filter(won),
    };
  };

  return {
    landBattles,
    navalBattles,
    attackers: camp(war.attackers, true),
    defenders: camp(war.defenders, false),
  };
}

export type Column = "participation" | "battle" | "attrition" | "ships" | "forts" | "provinces";

/** The columns that some member has a figure in. Participation needs more than two members. */
export function frontColumns(camps: Camp[]): Column[] {
  const members = camps.flatMap((x) => x.members.map((x) => x.figures));
  const any = (f: (x: Figures) => unknown) => members.some((x) => !!f(x));
  return (
    [
      ["participation", () => members.length > 2],
      ["battle", () => any((x) => x.battle)],
      ["attrition", () => any((x) => x.attrition)],
      ["ships", () => any((x) => x.ships)],
      ["forts", () => any((x) => x.forts.length)],
      ["provinces", () => any((x) => x.gained.length || x.ceded.length)],
    ] as const
  ).flatMap(([column, shown]) => (shown() ? [column] : []));
}

/** Rows of the front, top to bottom, at fixed heights */
export type FrontRow = { y: number; h: number } & (
  | { kind: "head" }
  | { kind: "camp"; camp: Camp; row: CampRow }
  | { kind: "sea"; camp: Camp }
  | { kind: "half"; camp: Camp }
  | { kind: "front" }
);

export const ROW = 28;
const HEAD = 40;
const SEA = 32;
const HALF = 84;
const GUTTER_LINE = 22;

/**
 * The row table that the names, the chart and the numbers are all laid out
 * from, so they align without measuring. A camp's sea band, with charted
 * naval battles, sits outside its land half; the halves meet at the axis.
 */
export function frontRows(
  attackers: Camp,
  defenders: Camp,
  { land, sea, gutterLines }: { land: boolean; sea: boolean; gutterLines: number },
) {
  const bare = !land && !sea && attackers.rows.length === 0 && defenders.rows.length === 0;
  const half = bare ? ROW : Math.max(land ? HALF : 56, ROW + GUTTER_LINE * gutterLines + 6);
  const camp = (camp: Camp) =>
    camp.rows.map((row) => ({ kind: "camp" as const, camp, row, h: ROW }));
  const seaBand = (camp: Camp) => (sea ? [{ kind: "sea" as const, camp, h: SEA }] : []);
  const rows = [
    { kind: "head" as const, h: HEAD },
    ...camp(attackers),
    ...seaBand(attackers),
    { kind: "half" as const, camp: attackers, h: half },
    { kind: "front" as const, h: bare ? 1 : 24 },
    { kind: "half" as const, camp: defenders, h: half },
    ...seaBand(defenders),
    ...camp(defenders),
  ];
  let y = 0;
  const placed = rows.map((x) => {
    const row = { ...x, y } as FrontRow;
    y += x.h;
    return row;
  });
  return { rows: placed, height: y, bare };
}
