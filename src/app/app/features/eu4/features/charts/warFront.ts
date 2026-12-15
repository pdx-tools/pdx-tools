import type { FortFall, ProvinceConquer } from "@/wasm/wasm_eu4";
import { addDays, formatIsoDate, parseDate } from "@/features/timeline/date";
import { check } from "@/lib/isPresent";
import type { BattleInfo, WarInfo, WarParticipant } from "../../worker/module";

/** A battle that no regiment fought in on the attacking side was fought at sea */
export const isNaval = (x: BattleInfo) =>
  x.attacker.infantry + x.attacker.cavalry + x.attacker.artillery === 0;

/** A battle side's regiments, or its ships at sea */
export const forces = (x: BattleInfo["attacker"], naval: boolean) =>
  naval
    ? x.heavy_ship + x.light_ship + x.galley + x.transport
    : x.infantry + x.cavalry + x.artillery;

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
function campRows({ members }: Camp, expanded: boolean): CampRow[] {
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

export type WarModel = ReturnType<typeof warModel>;

/** The war as two camps, its battles split by land and sea, and the end of its time axis */
export function warModel(war: WarInfo) {
  const end = war.endDate ?? formatIsoDate(addDays(check(parseDate(war.startDate)), war.days));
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
      total: sumFigures(members.map((x) => x.figures)),
      landWon: landBattles.filter(won),
      seaWon: navalBattles.filter(won),
    };
  };

  return {
    end,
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
/** A line of battles won beside a camp's half */
export const GUTTER_LINE = 22;
const HEAD = 40;
const SEA = 32;
const HALF = 84;

/**
 * The row table that the names, the chart and the numbers are all laid out
 * from, so they align without measuring. A camp's sea band, with charted
 * naval battles, sits outside its land half; the halves meet at the axis.
 * Beside each half are the battles its camp won: on land, and at sea when
 * the naval battles are too few to chart.
 */
export function frontLayout(
  { landBattles, navalBattles, attackers, defenders }: WarModel,
  expanded: { attackers: boolean; defenders: boolean },
) {
  const land = landBattles.length >= 3 ? landBattles : [];
  const sea = navalBattles.length >= 3 ? navalBattles : [];
  const gutter = [
    ...(landBattles.length > 0 ? (["land"] as const) : []),
    ...(navalBattles.length > 0 && sea.length === 0 ? (["sea"] as const) : []),
  ];
  const campRow = (camp: Camp, expanded: boolean) =>
    campRows(camp, expanded).map((row) => ({ kind: "camp" as const, camp, row, h: ROW }));
  const above = campRow(attackers, expanded.attackers);
  const below = campRow(defenders, expanded.defenders);
  const forts = attackers.total.forts.length + defenders.total.forts.length > 0;
  const chart = land.length + sea.length + above.length + below.length > 0 || forts;
  const lines = ROW + GUTTER_LINE * gutter.length;
  const half = chart ? Math.max(land.length > 0 ? HALF : 56, lines + 6) : lines;
  const seaBand = (camp: Camp) => (sea.length > 0 ? [{ kind: "sea" as const, camp, h: SEA }] : []);
  const rows = [
    { kind: "head" as const, h: HEAD },
    ...above,
    ...seaBand(attackers),
    { kind: "half" as const, camp: attackers, h: half },
    { kind: "front" as const, h: chart ? 24 : 1 },
    { kind: "half" as const, camp: defenders, h: half },
    ...seaBand(defenders),
    ...below,
  ];
  let y = 0;
  const placed = rows.map((x) => {
    const row = { ...x, y } as FrontRow;
    y += x.h;
    return row;
  });
  return { rows: placed, height: y, chart, land, sea, gutter };
}
