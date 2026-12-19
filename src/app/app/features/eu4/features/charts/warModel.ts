import type { FortFall, ProvinceConquer } from "@/wasm/wasm_eu4";
import {
  addDays,
  dateFromDayNumber,
  dayNumber,
  formatIsoDate,
  MONTH_ABBR,
  parseDate,
} from "@/features/timeline/date";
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

  const attackers = camp(war.attackers, true);
  const defenders = camp(war.defenders, false);
  // A battle's side names one country, which may not be listed as a member
  const members = new Map(
    [...attackers.members, ...defenders.members].map((x) => [x.country.tag, x]),
  );
  const leaders = new Map(
    war.battles.map((x) => [
      x,
      {
        attacker: members.get(x.attacker.country.tag),
        defender: members.get(x.defender.country.tag),
      },
    ]),
  );

  return { war, end, landBattles, navalBattles, attackers, defenders, leaders };
}

/** A war's side by its leader, which a battle names rather than its own attacker and defender */
export const sideName = ({ war }: WarModel, attacking: boolean) => {
  const { name } = (attacking ? war.attackers : war.defenders).original;
  return `${name}${name.endsWith("s") ? "'" : "'s"} side`;
};

/** The members that led a battle's sides, where they're listed */
export const battleLeaders = (model: WarModel, battle: BattleInfo) =>
  model.leaders.get(battle) ?? { attacker: undefined, defender: undefined };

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
  /** A camp's name and totals, on a lane of all its forts, or its lone member's */
  | { kind: "total"; camp: Camp }
  /** A camp's swarm of battles won on land, with their counts beside it */
  | { kind: "half"; camp: Camp }
  | { kind: "front" }
);

export const ROW = 28;
/** The line of a camp's wins on land beside its half */
export const LAND_LINE = 22;
/** The quieter line of its wins at sea, nearer the axis */
export const SEA_LINE = 16;
const HEAD = 40;
/** The size key's two lines beside the defenders' half, clear of their totals */
const KEY_FLOOR = 48;
/** The room between a half's swarm, or its lines, and its camp's row */
const PAD = 6;
/** The plot's inset from the chart's edges, so marks at the war's ends aren't cut */
const INSET = 8;
/** The radius of a battle with few men lost, or with many in a dense swarm */
export const RMIN = 2.5;
/** Room between packed circles */
const GAP = 0.5;

/** Both sides' men lost in a land battle */
export const menLost = (x: BattleInfo) => x.attacker.losses + x.defender.losses;

/** A pyrrhic win: the victor lost half again the men of the side it beat, and a quarter of its army */
export const pyrrhic = (x: BattleInfo) => {
  const [won, beat] = x.attackerWon ? [x.attacker, x.defender] : [x.defender, x.attacker];
  return won.losses >= 1.5 * beat.losses && won.losses >= 0.25 * forces(won);
};

/**
 * Distances from an axis that pack circles outward from it without overlap,
 * the largest placed first, each at the least distance clear of those before.
 * No circle leaves its x.
 */
export function packSwarm(items: readonly { x: number; r: number }[]): number[] {
  const d = Array<number>(items.length).fill(0);
  const placed: number[] = [];
  const order = items.map((_, i) => i).toSorted((a, b) => items[b].r - items[a].r);
  for (const i of order) {
    const { x, r } = items[i];
    const reach = (j: number) => items[j].r + r + GAP;
    const near = placed.filter((j) => Math.abs(items[j].x - x) < reach(j));
    const clear = (at: number) =>
      near.every((j) => (items[j].x - x) ** 2 + (d[j] - at) ** 2 >= reach(j) ** 2 - 0.01);
    const floor = r + 1;
    // On the axis, touching a placed circle on either side, or past them all
    const candidates = [
      floor,
      ...near.flatMap((j) => {
        const dy = Math.sqrt(reach(j) ** 2 - (items[j].x - x) ** 2);
        return [d[j] - dy, d[j] + dy];
      }),
      Math.max(floor, ...near.map((j) => d[j] + reach(j))),
    ];
    d[i] = Math.min(...candidates.filter((at) => at >= floor && clear(at)));
    placed.push(i);
  }
  return d;
}

/** A land battle's circle, beside the axis on its victor's side */
export type Circle = {
  battle: BattleInfo;
  attacking: boolean;
  x: number;
  r: number;
  /** Its center's distance from the axis */
  d: number;
};

/**
 * Each land battle's circle, its area the men lost on both sides, packed
 * on its victor's side. The radius scale fits the halves, never the dates:
 * a sparse swarm grows up to r 12 while both stay within 44px, and a dense
 * one shrinks to r 6 to fit 60px, past which a half grows instead.
 */
export function swarm(battles: BattleInfo[], X: (date: string) => number) {
  const peak = Math.max(1, ...battles.map(menLost));
  const at = (rmax: number) => {
    const radius = (men: number) => Math.max(RMIN, Math.sqrt(men / peak) * rmax);
    const camp = (attacking: boolean) => {
      const items = battles
        .filter((x) => x.attackerWon === attacking)
        .map((battle) => ({ battle, attacking, x: X(battle.date), r: radius(menLost(battle)) }));
      const d = packSwarm(items);
      return items.map((x, i): Circle => ({ ...x, d: d[i] }));
    };
    const [won, lost] = [camp(true), camp(false)];
    const depth = (xs: Circle[]) => Math.max(0, ...xs.map((x) => x.d + x.r));
    return {
      rmax,
      radius,
      circles: [...won, ...lost],
      depth: { attacking: depth(won), defending: depth(lost) },
    };
  };
  const deepest = (x: ReturnType<typeof at>) => Math.max(x.depth.attacking, x.depth.defending);
  let fit = at(9);
  if (deepest(fit) <= 44) {
    for (let rmax = 9.5; rmax <= 12; rmax += 0.5) {
      const next = at(rmax);
      if (deepest(next) > 44) break;
      fit = next;
    }
  } else {
    while (deepest(fit) > 59 && fit.rmax > 6) fit = at(fit.rmax - 0.5);
  }
  return { ...fit, peak };
}

type Placed<T> = T & { y: number };

/**
 * A date's day in the game's calendar, which has no 29 February, as the map
 * counts them: the chart and its axis place days by it.
 */
const gameDay = (date: string) => dayNumber(check(parseDate(date)));

/**
 * The row table that the names, the chart and the numbers are all laid out
 * from, so they align without measuring. Each camp's row of totals sits
 * between its members and its half of the swarm, and the halves meet at
 * the axis, as deep as their swarms are in a chart this wide.
 */
export function frontLayout(
  model: WarModel,
  expanded: { attackers: boolean; defenders: boolean },
  width: number,
) {
  const { war, end, landBattles, navalBattles, attackers, defenders } = model;
  const start = gameDay(war.startDate);
  const span = Math.max(1, gameDay(end) - start);
  const plot = { x0: INSET, x1: Math.max(INSET + 1, width - INSET) };
  /** A day of the war's x, from its first day to its end, the war's span */
  const dayX = (day: number) => plot.x0 + (day / span) * (plot.x1 - plot.x0);
  const X = (date: string) => dayX(gameDay(date) - start);
  // Until the chart has a width, there's nothing to pack the swarm into
  const fit = swarm(width > 0 ? landBattles : [], X);

  // Beside a half, its wins on land, then at sea nearest the axis
  const lines = (camp: Camp) => [
    ...(landBattles.length > 0 ? (["land"] as const) : []),
    ...(camp.seaWon.length > 0 ? (["sea"] as const) : []),
  ];
  const gutter = { attacking: lines(attackers), defending: lines(defenders).toReversed() };
  const rowsAbove = campRows(attackers, expanded.attackers);
  const rowsBelow = campRows(defenders, expanded.defenders);
  const forts = attackers.total.forts.length + defenders.total.forts.length > 0;
  const chart = war.battles.length + rowsAbove.length + rowsBelow.length > 0 || forts;

  // Each row goes below the last, in the order they're placed
  let y = 0;
  const place = <T extends { h: number }>(row: T): Placed<T> => {
    const placed = { ...row, y };
    y += row.h;
    return placed;
  };
  const camp = (camp: Camp, rows: CampRow[]) =>
    rows.map((row) => place({ kind: "camp" as const, camp, row, h: ROW }));
  const total = (camp: Camp) => place({ kind: "total" as const, camp, h: ROW });
  // A few battles read by their tooltips without a key of their sizes
  const sized = landBattles.length > 3;
  const half = (camp: Camp, kinds: ("land" | "sea")[], depth: number) => {
    const text = kinds.reduce((acc, x) => acc + (x === "land" ? LAND_LINE : SEA_LINE), 0);
    const h = PAD + Math.max(text, Math.ceil(depth)) + 2;
    // The defenders' half has the size key beside it
    return place({
      kind: "half" as const,
      camp,
      h: sized && !camp.attacking ? Math.max(h, KEY_FLOOR) : h,
    });
  };

  const head = place({ kind: "head" as const, h: HEAD });
  const above = camp(attackers, rowsAbove);
  const attackersTotal = total(attackers);
  const attacking = half(attackers, gutter.attacking, fit.depth.attacking);
  const front = place({ kind: "front" as const, h: !chart ? 1 : navalBattles.length ? 26 : 22 });
  const defending = half(defenders, gutter.defending, fit.depth.defending);
  const defendersTotal = total(defenders);
  const below = camp(defenders, rowsBelow);

  const rows: FrontRow[] = [
    head,
    ...above,
    attackersTotal,
    attacking,
    front,
    defending,
    defendersTotal,
    ...below,
  ];
  return {
    model,
    rows,
    height: y,
    head,
    front,
    halves: { attacking, defending },
    totals: { attacking: attackersTotal, defending: defendersTotal },
    chart,
    sized,
    gutter,
    plot,
    span,
    dayX,
    X,
    swarm: fit,
  };
}

export type FrontLayout = ReturnType<typeof frontLayout>;

/** A member's time in the war, or, for a camp's row, the war's */
export type Lane = { member: Member | null; attacking: boolean; y: number };

/** Forts that a lane took close enough together to be one mark */
export type FortGroup = {
  row: FrontRow;
  /** The lane's identity, which outlasts a new layout */
  lane: string;
  attacking: boolean;
  /** Ticks on a camp's lane of all its members' forts, instead of diamonds */
  rug: boolean;
  falls: FortFall[];
  xs: number[];
  x: number;
  y: number;
};

/** Naval battles that a camp won close enough together to be one tick, as long as their count */
export type SeaGroup = {
  attacking: boolean;
  battles: BattleInfo[];
  x: number;
  /** The tick's ends, from the axis' rule on the victor's side */
  y0: number;
  y1: number;
};

/** Items in order, each joining the last group while it's within reach of it */
function groupBy<T>(xs: T[], x: (x: T) => number, within: (group: T[], x: number) => boolean) {
  const groups: T[][] = [];
  for (const item of xs) {
    const last = groups.at(-1);
    if (last && within(last, x(item))) last.push(item);
    else groups.push([item]);
  }
  return groups;
}

/**
 * The chart's marks, in the row table's pixels: each lane and its forts,
 * the swarm's circles and the naval ticks on the axis.
 */
export function frontMarks({ model, rows, front, halves, X, swarm }: FrontLayout) {
  const mid = (row: FrontRow) => row.y + row.h / 2;
  const lanes = rows.flatMap((row): Lane[] =>
    row.kind === "total"
      ? [{ member: row.camp.single, attacking: row.camp.attacking, y: mid(row) }]
      : row.kind === "camp" && row.row.kind === "member"
        ? [{ member: row.row.member, attacking: row.camp.attacking, y: mid(row) }]
        : [],
  );

  const forts = rows.flatMap((row): FortGroup[] => {
    const falls =
      row.kind === "total"
        ? row.camp.total.forts
        : row.kind !== "camp"
          ? []
          : row.row.kind === "member"
            ? row.row.member.figures.forts
            : row.row.kind === "others"
              ? row.row.figures.forts
              : [];
    if (falls.length === 0 || (row.kind !== "camp" && row.kind !== "total")) return [];
    const rug = row.kind === "total" && !row.camp.single;
    const side = row.camp.attacking ? "attackers" : "defenders";
    const lane =
      row.kind === "camp" && row.row.kind === "member"
        ? row.row.member.country.tag
        : `${row.kind === "total" ? "total" : "others"}:${side}`;
    const sorted = falls.toSorted((a, b) => a.date.localeCompare(b.date));
    return groupBy(
      sorted,
      (x) => X(x.date),
      (group, x) => x - X(group.at(-1)!.date) <= 6,
    ).map((falls) => {
      const xs = falls.map((x) => X(x.date));
      const x = (xs[0] + xs.at(-1)!) / 2;
      return { row, lane, attacking: row.camp.attacking, rug, falls, xs, x, y: mid(row) };
    });
  });

  const circles = swarm.circles.map((x) => {
    const half = x.attacking ? halves.attacking : halves.defending;
    return { ...x, y: x.attacking ? half.y + half.h - x.d : half.y + x.d };
  });

  // A tick's length is its count's, so a camp's ink at sea is its wins
  const groups = [true, false].flatMap((attacking) =>
    groupBy(
      model.navalBattles.filter((x) => x.attackerWon === attacking),
      (x) => X(x.date),
      (group, x) => x - X(group[0].date) <= 4,
    ).map((battles) => ({ attacking, battles })),
  );
  // A lone battle's tick is 4px, shorter only as the longest tick needs to fit
  // its half of the axis; pointing reaches past a short one
  const most = Math.max(1, ...groups.map((x) => x.battles.length));
  const perBattle = Math.min(4, (front.h / 2 - 1) / most);
  const sea = groups.map(({ attacking, battles }): SeaGroup => {
    const y0 = attacking ? front.y : front.y + front.h;
    const length = perBattle * battles.length;
    return {
      attacking,
      battles,
      x: battles.reduce((acc, x) => acc + X(x.date), 0) / battles.length,
      y0,
      y1: attacking ? y0 + length : y0 - length,
    };
  });

  return { lanes, forts, circles, sea };
}

export type FrontMarks = ReturnType<typeof frontMarks>;

/** A mark that the pointer or the keyboard is on */
export type Mark =
  | { kind: "land"; battle: BattleInfo }
  /** Naval battles: a tick's, or a table's row */
  | { kind: "sea"; battles: BattleInfo[] }
  /** Forts on a lane, by the lane and the falls, which outlast a new layout */
  | { kind: "forts"; lane: string; falls: FortFall[] };

export const sameMark = (a: Mark, b: Mark) =>
  a.kind === "land" && b.kind === "land"
    ? a.battle === b.battle
    : a.kind === "sea" && b.kind === "sea"
      ? a.battles[0] === b.battles[0]
      : a.kind === "forts" && b.kind === "forts" && a.lane === b.lane && a.falls[0] === b.falls[0];

/** What a view of the front holds: a mark, or a member whose battles stand out */
export type Selection = { mark: Mark } | { member: Member };
/** Where a selection is from: the chart, its axis, a battles table or a member's row */
export type Source = "chart" | "axis" | "table" | "member";
type Held = { selection: Selection; source: Source };

/**
 * What the front and its battles tables share: the pointer's selection and
 * the keyboard's, apart, so that the pointer passing over leaves the
 * keyboard's to come back to.
 */
export type FrontFocus = { hover: Held | null; focus: Held | null };
export type Channel = keyof FrontFocus;

export const noFocus: FrontFocus = { hover: null, focus: null };

/** A view selects on a channel, or lets go of what it holds there */
export function select(
  state: FrontFocus,
  channel: Channel,
  source: Source,
  selection: Selection | null,
): FrontFocus {
  const held = state[channel];
  if (selection === null) {
    return held?.source === source ? { ...state, [channel]: null } : state;
  }
  const same =
    held?.source === source &&
    ("mark" in held.selection && "mark" in selection
      ? sameMark(held.selection.mark, selection.mark)
      : "member" in held.selection &&
        "member" in selection &&
        held.selection.member === selection.member);
  return same ? state : { ...state, [channel]: { selection, source } };
}

/** The selection that shows: the pointer's over the keyboard's */
export const shown = (x: FrontFocus) => x.hover ?? x.focus;

/** The battles of a mark */
export const markBattles = (mark: Mark) =>
  mark.kind === "land" ? [mark.battle] : mark.kind === "sea" ? mark.battles : [];

/**
 * The mark nearest a point in the row table's pixels. In a half, it's the
 * half's nearest battle, so moving between circles never drops one; on a
 * lane, its nearest forts in reach. The axis's row is the axis's own.
 */
export function pickMark(
  { rows, plot }: FrontLayout,
  marks: FrontMarks,
  x: number,
  y: number,
  reach = 8,
): Mark | null {
  if (x < plot.x0 - 10 || x > plot.x1 + 10) return null;
  const row = rows.find((row) => y >= row.y && y < row.y + row.h);
  if (!row) return null;
  if (row.kind === "half") {
    let best: Circle | null = null;
    let edge = Infinity;
    for (const circle of marks.circles) {
      if (circle.attacking !== row.camp.attacking) continue;
      const distance = Math.hypot(x - circle.x, y - circle.y) - circle.r;
      if (distance < edge) [best, edge] = [circle, distance];
    }
    return best && { kind: "land", battle: best.battle };
  }
  let best: FortGroup | null = null;
  let distance = reach;
  for (const group of marks.forts) {
    if (group.row !== row) continue;
    const d = Math.max(0, group.xs[0] - x, x - group.xs.at(-1)!);
    if (d <= distance) [best, distance] = [group, d];
  }
  return best && { kind: "forts", lane: best.lane, falls: best.falls };
}

const YEAR = 365;

/**
 * The axis' labels, placed by their width so none collides: the war's ends
 * first, with "now" for one still going, then whole years at a step at
 * least 44px apart, each 8px clear of the others and ticked. A war of under
 * two years counts its months instead, January by its year.
 */
export function axisLabels(
  { war, end }: WarModel,
  { x0, x1 }: FrontLayout["plot"],
  measure: (text: string) => number,
) {
  const start = gameDay(war.startDate);
  const span = Math.max(1, gameDay(end) - start);
  const X = (t: number) => x0 + ((t - start) / span) * (x1 - x0);
  const year = (t: number) => dateFromDayNumber(t).year;
  const month = (t: number) => MONTH_ABBR[dateFromDayNumber(t).month];
  const short = span < 2 * YEAR;
  const placed: {
    x: number;
    text: string;
    align: "left" | "center" | "right";
    left: number;
    width: number;
  }[] = [];
  const place = (x: number, text: string, align: "left" | "center" | "right") => {
    const width = measure(text);
    const left = align === "left" ? x : align === "right" ? x - width : x - width / 2;
    const taken = placed.some(
      (other) => left < other.left + other.width + 8 && left + width > other.left - 8,
    );
    if (left < x0 - 1 || left + width > x1 + 1 || taken) return;
    placed.push({ x, text, align, left, width });
  };
  const ends = (t: number) => (short ? `${month(t)} ${year(t)}` : String(year(t)));
  const first = ends(start);
  const last = war.endDate === undefined ? "now" : ends(start + span);
  place(x0, first, "left");
  if (last !== first) place(x1, last, "right");

  // Between the ends, a step's starts of years, or of months
  const months = short
    ? ([1, 2, 3, 6].find((x) => ((x * YEAR) / 12 / span) * (x1 - x0) >= 44) ?? 12)
    : 12 * ([1, 2, 5, 10, 20, 50].find((x) => ((x * YEAR) / span) * (x1 - x0) >= 44) ?? 100);
  const from = dateFromDayNumber(start);
  const firstMonth = from.year * 12 + from.month;
  for (let at = Math.ceil(firstMonth / months) * months; ; at += months) {
    const t = dayNumber({ year: Math.floor(at / 12), month: (at % 12) + 1, day: 1 });
    if (t >= start + span) break;
    const text = at % 12 === 0 ? String(at / 12) : month(t);
    // A year that an end already names
    if (text !== first && text !== last) place(X(t), text, "center");
  }
  return placed;
}

/** A day of the war that the axis stops at: its battles, forts' falls and peace */
export type WarEvent = {
  /** Days after the war's start */
  day: number;
  battles: BattleInfo[];
  falls: FortFall[];
  peace: boolean;
};

/** The war's days with an event, in order */
export function warEvents({ war }: WarModel): WarEvent[] {
  const start = gameDay(war.startDate);
  const days = new Map<string, WarEvent>();
  const on = (date: string) => {
    let event = days.get(date);
    if (!event) {
      event = { day: gameDay(date) - start, battles: [], falls: [], peace: false };
      days.set(date, event);
    }
    return event;
  };
  for (const battle of war.battles) on(battle.date).battles.push(battle);
  for (const fall of war.fortFalls) on(fall.date).falls.push(fall);
  if (war.endDate) on(war.endDate).peace = true;
  return [...days.values()].toSorted((a, b) => a.day - b.day);
}

/** The day at x on the axis: the nearest event's within 6px, else the day under it */
export function snapDay(x: number, events: readonly WarEvent[], { plot, span, dayX }: FrontLayout) {
  // Past the war's ends, the ends' days
  const at = Math.min(Math.max(x, plot.x0), plot.x1);
  let [best, distance] = [Math.round(((at - plot.x0) / (plot.x1 - plot.x0)) * span), 6];
  for (const { day } of events) {
    const d = Math.abs(dayX(day) - at);
    if (d <= distance) [best, distance] = [day, d];
  }
  return best;
}

/**
 * The day that a key on the axis goes to from a day, which may be outside
 * the war, or null for a key that isn't the axis's: the arrows go to the
 * events either side, and past the last one to the save's day, else stay;
 * Shift a day; Home to the war's first day; and End to the day before its
 * peace, its last front, or in a war still going, to its last day.
 */
export function axisStep(
  key: string,
  shift: boolean,
  from: number,
  events: readonly WarEvent[],
  { span, save }: { span: number; save: number },
): number | null {
  switch (key) {
    case "Home":
      return 0;
    // The map shows a peace's treaty on its day, so the day before is the last front
    case "End":
      return Math.max(0, events.at(-1)?.peace ? span - 1 : span);
    case "ArrowRight":
    case "ArrowUp":
    case "ArrowLeft":
    case "ArrowDown": {
      const forward = key === "ArrowRight" || key === "ArrowUp";
      if (shift) return Math.min(span, Math.max(0, Math.min(from, span) + (forward ? 1 : -1)));
      return forward
        ? (events.find((x) => x.day > from)?.day ?? Math.max(from, save))
        : (events.findLast((x) => x.day < from)?.day ?? from);
    }
    default:
      return null;
  }
}

/**
 * The mark of a day's event: its first land battle, else its naval
 * battles' tick, else the lane of its forts, a member's over its camp's,
 * with only that day's battles or falls.
 */
export function eventMark(
  events: readonly WarEvent[],
  marks: FrontMarks,
  day: number,
): Mark | null {
  const event = events.find((x) => x.day === day);
  if (!event) return null;
  const circle = marks.circles.find((x) => event.battles.includes(x.battle));
  if (circle) return { kind: "land", battle: circle.battle };
  const tick = marks.sea.find((x) => x.battles.some((battle) => event.battles.includes(battle)));
  if (tick) return { kind: "sea", battles: tick.battles.filter((x) => event.battles.includes(x)) };
  const lanes = marks.forts.filter((x) => x.falls.some((fall) => event.falls.includes(fall)));
  const lane = lanes.find((x) => !x.rug) ?? lanes[0];
  return lane
    ? { kind: "forts", lane: lane.lane, falls: lane.falls.filter((x) => event.falls.includes(x)) }
    : null;
}
