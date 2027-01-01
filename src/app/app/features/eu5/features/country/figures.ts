import { DAYS_PER_YEAR, yearOf } from "@/lib/gameDate";
import type { CountryDetail, Relation, RelationKind, War } from "@/wasm/wasm_eu5";
import { averagePrices, inOneRealm, NONE, POP_TYPES, sumBy } from "../../tables";
import type { PopGroup, Tables } from "../../tables";
import type { Land as Ground } from "../land/measures";
import { landAt } from "../land/rows";
import { madeBy } from "../trade/figures";
import { sidesOf } from "../war";
import type { OwnWar } from "../war";

/** What a location, or several of them, amounts to */
export interface Land extends Ground {
  rgo: number;
  /** Building levels that the owner of the land owns there. Null until they are read. */
  levels: number | null;
  /** People gained in a year by births less deaths, at last month's rate */
  natural: number;
}

export interface Place extends Land {
  control: number;
  /** Location row */
  row: number;
  name: string;
  province: number;
  provinceName: string;
  /** Index into `LOCATION_RANKS` */
  rank: number;
  good: number;
  market: number;
  access: number;
}

/** The locations that a country owns. `levels` is by location row. */
export function placesOf(
  t: Tables["locations"],
  owner: number,
  levels?: ArrayLike<number>,
): Place[] {
  const places: Place[] = [];
  t.owner.forEach((of, row) => {
    if (of === owner) places.push(placeAt(t, row, levels));
  });
  return places;
}

export const placeAt = (
  t: Tables["locations"],
  row: number,
  levels?: ArrayLike<number>,
): Place => ({
  row,
  name: t.names[row],
  province: t.province[row],
  provinceName: t.provinces[t.province[row]] ?? "No province",
  rank: t.rank[row],
  good: t.rawMaterial[row],
  market: t.market[row],
  access: t.marketAccess[row],
  ...landAt(t, row),
  natural: t.natural[row],
  rgo: t.rgoLevel[row],
  levels: levels?.[row] ?? null,
});

export interface Province extends Land {
  row: number;
  name: string;
  count: number;
}

export function provincesOf(places: readonly Place[]): Province[] {
  return [...Map.groupBy(places, (place) => place.province)].map(([row, land]) => {
    const sum = (key: Exclude<keyof Land, "control">) =>
      land.reduce((total, place) => total + (place[key] ?? 0), 0);
    const development = sum("development");
    const effective = sum("effective");
    return {
      row,
      name: land[0].provinceName,
      count: land.length,
      people: sum("people"),
      natural: sum("natural"),
      development,
      effective,
      wealth: sum("wealth"),
      taxBase: sum("taxBase"),
      rgo: sum("rgo"),
      levels: land[0].levels === null ? null : sum("levels"),
      control: development > 0 ? effective / development : null,
    };
  });
}

/** Building levels that the owner of each location owns there, by location row */
export function ownLevels({ buildings, locations }: Pick<Tables, "buildings" | "locations">) {
  const levels = new Float64Array(locations.location.length);
  buildings.location.forEach((location, i) => {
    if (buildings.owner[i] === locations.owner[location]) levels[location] += buildings.levels[i];
  });
  return levels;
}

/** The religion with the most people in each of the `size` locations, by location row */
export function mainReligions(
  pops: Pick<Tables["pops"], "location" | "religion" | "people">,
  size: number,
): Uint16Array {
  const followers = new Map<number, number>();
  const most = new Float64Array(size);
  const main = new Uint16Array(size).fill(NONE);
  pops.location.forEach((location, pop) => {
    const religion = pops.religion[pop];
    const key = location * 0x10000 + religion;
    const people = (followers.get(key) ?? 0) + pops.people[pop];
    followers.set(key, people);
    if (people > most[location]) {
      most[location] = people;
      main[location] = religion;
    }
  });
  return main;
}

/** People and their pop types, of one group or of several */
export type People = Pick<PopGroup, "people" | "kinds">;

/** The part of a group's people that would need another pop type to live like the other group */
function apart(a: People, b: People) {
  return (
    a.kinds.reduce((sum, people, kind) => {
      return sum + Math.abs(people / a.people - b.kinds[kind] / b.people);
    }, 0) / 2
  );
}

export function sumGroups(groups: readonly People[]): People {
  const kinds = new Float64Array(POP_TYPES.length);
  for (const group of groups) group.kinds.forEach((people, kind) => (kinds[kind] += people));
  return { people: groups.reduce((sum, { people }) => sum + people, 0), kinds };
}

/** A culture counts as one that lives unlike its country from this part of its people on, */
const UNLIKE = 0.25;
/** and the country is mixed when such cultures have this part of its people. */
const MIXED = 0.1;

/**
 * The cultures of a country whose peoples live unlike each other, or null where
 * they live alike and a grid by pop type says nothing. The `drawn` largest come
 * first, each next to the one it is most like; the rest follow by size.
 */
export function mixedCultures(
  cultures: readonly PopGroup[],
): { rows: PopGroup[]; drawn: number } | null {
  const all = sumGroups(cultures);
  const large = cultures.filter((culture) => culture.people >= all.people / 100);
  const unlike = large.filter((culture) => apart(culture, all) >= UNLIKE);
  if (unlike.length === 0 || sumGroups(unlike).people < all.people * MIXED) return null;

  const drawn = large.slice(0, 12);
  const peasants = (culture: PopGroup) => culture.kinds[0] / culture.people;
  const left = drawn.toSorted((a, b) => peasants(b) - peasants(a));
  const rows = left.splice(0, 1);
  while (left.length > 0) {
    const last = rows[rows.length - 1];
    const next = left.reduce((a, b) => (apart(b, last) < apart(a, last) ? b : a));
    rows.push(...left.splice(left.indexOf(next), 1));
  }
  const isDrawn = new Set(drawn);
  return {
    rows: [...rows, ...cultures.filter((culture) => !isDrawn.has(culture))],
    drawn: rows.length,
  };
}

export interface CountryGood {
  /** Good row */
  row: number;
  units: number;
  worldUnits: number;
  /** Ducats, at the world's average price by the units that each market made */
  output: number;
  /** Ducats for a unit, the world's average by the units bought. Null where nobody bought any. */
  paid: number | null;
  basePrice: number;
  /** The country's place by units, 1 for the most */
  rank: number;
}

/** What a country made last month */
export function goodsOf(
  { countryGoods: made, trade }: Pick<Tables, "countryGoods" | "trade">,
  country: number,
): CountryGood[] {
  const own = new Map<number, number>();
  made.country.forEach((row, i) => {
    if (row === country && madeBy(made, i) > 0) own.set(made.good[i], madeBy(made, i));
  });
  const above = new Uint32Array(trade.goods.length);
  made.good.forEach((good, i) => {
    if (madeBy(made, i) > (own.get(good) ?? Infinity)) above[good]++;
  });
  const units = sumBy(null, trade.good, trade.goods.length, trade.made);
  const average = averagePrices(trade, trade.made);
  const paid = averagePrices(trade, trade.taken);
  return [...own].map(([row, amount]) => ({
    row,
    units: amount,
    worldUnits: units[row],
    output: amount * (average[row] ?? 0),
    paid: paid[row],
    basePrice: trade.basePrice[row],
    rank: above[row] + 1,
  }));
}

export interface BuildingKind {
  /** Row of `BuildingTable.kinds` */
  row: number;
  levels: number;
  workers: number;
}

/** The buildings of these rows by kind, the most levels first. Not a kind whose first level is under construction. */
export function buildingKinds(
  buildings: Tables["buildings"],
  rows: readonly number[],
): BuildingKind[] {
  return [...Map.groupBy(rows, (row) => buildings.kind[row])]
    .map(([row, of]) => {
      const add = (column: Float32Array) => of.reduce((sum, row) => sum + column[row], 0);
      return { row, levels: add(buildings.levels), workers: add(buildings.workers) };
    })
    .filter(({ levels }) => levels > 0)
    .sort((a, b) => b.levels - a.levels);
}

/** Land that came from one country, or went to it */
export interface Move {
  /** Country row, also of a former country, `NONE` for unowned land or `UNKNOWN` */
  row: number;
  locations: number;
  /** The day of each, or `NONE` */
  days: number[];
}

function addMove(moves: Map<number, Move>, row: number, day: number) {
  const move = moves.get(row) ?? { row, locations: 0, days: [] };
  move.locations++;
  move.days.push(day);
  moves.set(row, move);
}

/**
 * What a country took and lost with the last change of each location, for a save
 * without the earlier owners. Not what its subjects or its overlord have of it.
 */
export function lastMoves(
  {
    countries: { overlord },
    locations: { owner, previousOwner, ownerSince },
  }: Pick<Tables, "countries" | "locations">,
  country: number,
): { gained: Move[]; lost: Move[] } {
  const gained = new Map<number, Move>();
  const lost = new Map<number, Move>();
  owner.forEach((now, location) => {
    const from = previousOwner[location];
    const since = ownerSince[location];
    if ((now !== country && from !== country) || since === NONE || from === NONE) return;
    if (now === from || inOneRealm(overlord, now, from)) return;
    if (now === country) addMove(gained, from, since);
    else addMove(lost, now, since);
  });
  return { gained: [...gained.values()], lost: [...lost.values()] };
}

const YEAR_AND_A_HALF = DAYS_PER_YEAR * 1.5;

/**
 * Where a line across saves jumps because land came or went at once, and
 * stayed: a tenth of the locations or more, between saves at most a year and a
 * half apart. A revolt that ended within the next saves is none, nor is its end.
 */
export function landJumps(
  at: readonly number[],
  locations: readonly (number | null)[],
): { at: number; by: number }[] {
  const near = (from: number, to: number) =>
    locations
      .slice(Math.max(0, from), to)
      .filter((count) => count !== null)
      .sort((a, b) => a - b);
  return at.flatMap((day, i) => {
    const before = locations[i - 1];
    const after = locations[i];
    if (!before || !after || day - at[i - 1] > YEAR_AND_A_HALF) return [];
    const by = after - before;
    if (Math.abs(by) < after / 10) return [];
    const next = near(i, i + 5);
    const last = near(i - 5, i);
    const later = next[next.length >> 1];
    const stayed =
      by > 0 ? Math.min(after, later) - last[last.length - 1] : Math.max(after, later) - last[0];
    return stayed / by >= 0.5 ? [{ at: day, by }] : [];
  });
}

/** Expenses in the months of the income. Both lists end with the last month, and one can be longer. */
export const expensesOf = ({
  monthlyIncome: income,
  monthlyBalance: balance,
}: Pick<CountryDetail, "monthlyIncome" | "monthlyBalance">) =>
  income.map((ducats, i) => {
    const left = balance.at(i - income.length);
    return left === undefined ? null : ducats - left;
  });

/** The year in which the civil war that a country is in began. Infinity without one. */
export function civilWarSince(
  wars: readonly War[],
  rebel: ArrayLike<number>,
  country: number,
): number {
  const war = wars.find(({ end, attacker, defender }) => {
    const leaders = [attacker.leader, defender.leader];
    return (
      end === undefined &&
      leaders.includes(country) &&
      leaders.some((leader) => leader !== undefined && rebel[leader] === 1)
    );
  });
  return war ? yearOf(war.start) : Infinity;
}

/** The wars that a country fought in, those that cost it the most men first */
export const warsOf = (wars: readonly War[], country: number): OwnWar[] =>
  wars
    .flatMap((war, row) => {
      const [side, enemy] = sidesOf(war, country);
      const own = side.side.countries.find((member) => member.country === country);
      return own ? { row, war, own, side, enemy } : [];
    })
    .sort((a, b) => (b.own.men ?? 0) - (a.own.men ?? 0));

/** The save keeps a war for a while after its end, and a country can make its peace before that. */
export const isAtWar = ({ war, own }: OwnWar) => war.end === undefined && !own.left;

/** The strongest first */
const TIES: Record<RelationKind, number> = {
  unionLeader: 0,
  union: 1,
  alliance: 2,
  guarantee: 3,
  royalMarriage: 4,
};

export interface Tie {
  /** The other country */
  row: number;
  /** All that ties the two, the strongest first */
  ties: Relation[];
}

/** A country's relations with each other country as one: the strongest first, and of these the oldest */
export const tiesOf = (relations: readonly Relation[]): Tie[] => {
  const ordered = relations.toSorted(
    (a, b) =>
      TIES[a.kind] - TIES[b.kind] || ((a.since ?? Infinity) < (b.since ?? Infinity) ? -1 : 1),
  );
  return [...Map.groupBy(ordered, ({ country }) => country)].map(([row, ties]) => ({
    row,
    ties,
  }));
};
