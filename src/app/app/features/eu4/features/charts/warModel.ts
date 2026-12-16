import type { FortFall, ProvinceConquer } from "@/wasm/wasm_eu4";
import { addDays, formatIsoDate, parseDate } from "@/features/timeline/date";
import { formatInt } from "@/lib/format";
import { check } from "@/lib/isPresent";
import type { BattleInfo, WarInfo, WarParticipant } from "../../worker/module";

/** A land battle side's men */
export const forces = (x: BattleInfo["attacker"]) => x.infantry + x.cavalry + x.artillery;

/** A battle that no regiment fought in on the attacking side was fought at sea */
const isNaval = (x: BattleInfo) => forces(x.attacker) === 0;

/**
 * A naval battle side's ships lost. Its ships are left out: the game's
 * count is often of what was left, so a side can lose more than it had.
 */
export const shipsLost = (losses: number) =>
  losses > 0 ? `−${formatInt(losses)} ${losses === 1 ? "ship" : "ships"}` : "No ships lost";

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

export type Member = WarParticipant & {
  leader: boolean;
  /** The leader, or the country the report was opened from, which a camp keeps in sight */
  pinned: boolean;
  /** Whether it made its peace before the war's end, or, in a war still going, before the save */
  left: boolean;
  figures: Figures;
};

export type CampRow =
  | { kind: "member"; member: Member }
  | { kind: "others"; members: Member[]; figures: Figures }
  | { kind: "collapse" };

export type Camp = {
  attacking: boolean;
  /** Members by participation, men lost, ships lost, forts taken, then provinces won or lost */
  members: Member[];
  /** The member that is the camp, when it has no other */
  single: Member | null;
  total: Figures;
  landWon: BattleInfo[];
  seaWon: BattleInfo[];
};

/** A camp shows this many rows at most, the last of them the others */
const CAMP_ROWS = 8;

/** How many provinces changed hands at the member's peace, won or lost */
const spoils = (x: Figures) => Math.abs(x.gained.length - x.ceded.length);

const sumFigures = (xs: Figures[]): Figures => ({
  participation: xs.reduce((acc, x) => acc + x.participation, 0),
  battle: xs.reduce((acc, x) => acc + x.battle, 0),
  attrition: xs.reduce((acc, x) => acc + x.attrition, 0),
  ships: xs.reduce((acc, x) => acc + x.ships, 0),
  forts: xs.flatMap((x) => x.forts),
  gained: xs.flatMap((x) => x.gained),
  ceded: xs.flatMap((x) => x.ceded),
});

/** The camp's rows: past the cap, the top members with the pinned among them, then the others */
function campRows({ members }: Camp, expanded: boolean): CampRow[] {
  if (members.length <= 1) return [];
  const rows = members.map((member) => ({ kind: "member" as const, member }));
  if (members.length <= CAMP_ROWS) return rows;
  if (expanded) return [...rows, { kind: "collapse" }];
  const unseen = members.slice(CAMP_ROWS - 1).filter((x) => x.pinned);
  const top = [...members.slice(0, CAMP_ROWS - 1 - unseen.length), ...unseen];
  const rest = members.filter((x) => !top.includes(x));
  return [
    ...rows.filter((x) => top.includes(x.member)),
    { kind: "others", members: rest, figures: sumFigures(rest.map((x) => x.figures)) },
  ];
}

export type WarModel = ReturnType<typeof warModel>;

/**
 * The war as two camps, its battles split by land and sea, and the end of its
 * time axis. A report opened from a country keeps that country in sight.
 */
export function warModel(war: WarInfo, from?: string) {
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
        const leader = tag === side.original.tag;
        const left = x.exited !== undefined && x.exited < end;
        return { ...x, leader, pinned: leader || tag === from, left, figures };
      })
      .toSorted(
        (a, b) =>
          b.figures.participation - a.figures.participation ||
          b.figures.battle + b.figures.attrition - a.figures.battle - a.figures.attrition ||
          b.figures.ships - a.figures.ships ||
          b.figures.forts.length - a.figures.forts.length ||
          spoils(b.figures) - spoils(a.figures),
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
    war,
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
/** The strip at a land half's outer edge that its bars stop short of */
export const HALF_EDGE = 14;
/** A line of battles won beside a camp's half */
export const GUTTER_LINE = 22;
const HEAD = 40;
const SEA = 24;
/** A land half with bars, so the bars past its edge strip still read */
const HALF = 60;

type Placed<T> = T & { y: number };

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
  const rowsAbove = campRows(attackers, expanded.attackers);
  const rowsBelow = campRows(defenders, expanded.defenders);
  const forts = attackers.total.forts.length + defenders.total.forts.length > 0;
  const chart = land.length + sea.length + rowsAbove.length + rowsBelow.length > 0 || forts;
  // A half is as tall as its name and battles won, or its bars
  const lines = ROW + GUTTER_LINE * gutter.length;
  const halfH = land.length > 0 ? Math.max(HALF, lines) : lines;

  // Each row goes below the last, in the order they're placed
  let y = 0;
  const place = <T extends { h: number }>(row: T): Placed<T> => {
    const placed = { ...row, y };
    y += row.h;
    return placed;
  };
  const camp = (camp: Camp, rows: CampRow[]) =>
    rows.map((row) => place({ kind: "camp" as const, camp, row, h: ROW }));
  const seaBand = (camp: Camp) =>
    sea.length > 0 ? place({ kind: "sea" as const, camp, h: SEA }) : null;
  const half = (camp: Camp) => place({ kind: "half" as const, camp, h: halfH });

  const head = place({ kind: "head" as const, h: HEAD });
  const above = camp(attackers, rowsAbove);
  const seaAbove = seaBand(attackers);
  const attacking = half(attackers);
  const front = place({ kind: "front" as const, h: chart ? 24 : 1 });
  const defending = half(defenders);
  const seaBelow = seaBand(defenders);
  const below = camp(defenders, rowsBelow);

  const rows: FrontRow[] = [
    head,
    ...above,
    ...(seaAbove ? [seaAbove] : []),
    attacking,
    front,
    defending,
    ...(seaBelow ? [seaBelow] : []),
    ...below,
  ];
  return {
    rows,
    height: y,
    head,
    front,
    halves: { attacking, defending },
    seaBands: seaAbove && seaBelow && { attacking: seaAbove, defending: seaBelow },
    chart,
    land,
    sea,
    gutter,
  };
}

export type FrontLayout = ReturnType<typeof frontLayout>;

/** Items that share a date, in the order of their first */
function byDate<T>(xs: T[], date: (x: T) => string) {
  const groups = new Map<string, T[]>();
  for (const x of xs) {
    const group = groups.get(date(x));
    if (group) group.push(x);
    else groups.set(date(x), [x]);
  }
  return [...groups.values()];
}

/**
 * The chart's marks, at the y of their rows: each member's lane, the forts
 * that a row took on a day, and the battles of a day, so that marks which
 * would cover each other are one.
 */
export function frontMarks({ rows, land, sea }: FrontLayout) {
  const mid = (row: FrontRow) => row.y + row.h / 2;
  // A lone member's lane goes on its name's line, by the axis, or with land
  // bars there, on the half's outer edge that the bars stop short of
  const loneLine = (row: FrontRow & { kind: "half" }) => {
    const edge = land.length > 0 ? HALF_EDGE / 2 : row.h - ROW / 2;
    return row.camp.attacking ? row.y + edge : row.y + row.h - edge;
  };
  const lanes = rows.flatMap((row) =>
    row.kind === "camp" && row.row.kind === "member"
      ? [{ member: row.row.member, attacking: row.camp.attacking, y: mid(row) }]
      : row.kind === "half" && row.camp.single
        ? [{ member: row.camp.single, attacking: row.camp.attacking, y: loneLine(row) }]
        : [],
  );
  const forts = rows.flatMap((row) => {
    const at = (attacking: boolean, falls: FortFall[], y: number) =>
      byDate(falls, (x) => x.date).map((falls) => ({ date: falls[0].date, falls, y, attacking }));
    if (row.kind === "half" && row.camp.single) {
      return at(row.camp.attacking, row.camp.single.figures.forts, loneLine(row));
    }
    if (row.kind !== "camp" || row.row.kind === "collapse") return [];
    const falls = row.row.kind === "member" ? row.row.member.figures.forts : row.row.figures.forts;
    return at(row.camp.attacking, falls, mid(row));
  });
  return {
    lanes,
    forts,
    land: byDate(land, (x) => x.date),
    sea: byDate(sea, (x) => x.date),
  };
}
