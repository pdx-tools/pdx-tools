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

/** A location that the country had at any time */
export interface PastLand {
  /** Location row */
  location: number;
  /** When it came to the country's realm and left it, oldest first */
  changes: LandChange[];
  /** Everyone who had it, also before the country */
  owners: Holder[];
}

/** Who had land from a day on */
interface Holder {
  day: number;
  /** False for one that came at an unknown time up to `day`, which is when the next one came */
  isDayKnown: boolean;
  owner: number;
}

export interface LandChange {
  /**
   * `NONE` where the save has no day. For land that went to an owner that the history
   * lacks, the latest that it can have been: when the next owner came.
   */
  day: number;
  gained: boolean;
  /** The country had it when the record starts. It can still change hands on that day. */
  isFirst: boolean;
  /** Who had it before, or has it next: a country row, also of a former country, `NONE` or `UNKNOWN` */
  other: number;
}

export interface LandHistory {
  land: PastLand[];
  /** Came to the country, and a subject has it now */
  given: Move[];
  /** The locations that someone else had on the day `recent`. Null where the save leaves a day out. */
  recent: ReadonlySet<number> | null;
  /** Changes in the number of locations of the country itself, oldest first, then those of day `NONE` */
  counts: { day: number; by: 1 | -1 }[];
}

function addMove(moves: Map<number, Move>, row: number, day: number) {
  const move = moves.get(row) ?? { row, locations: 0, days: [] };
  move.locations++;
  move.days.push(day);
  moves.set(row, move);
}

/**
 * Who truly had a location, from all its owners, oldest first. Whoever had it for a
 * day at most, such as in a revolt put down at once, never did. Nor did one that the
 * history lacks, if the land went back: nothing says that it was longer. One that
 * `handsOn` the land did have it.
 */
function holdersOf(
  entries: readonly Holder[],
  start: number,
  handsOn: (holder: Holder, next: Holder) => boolean,
): Holder[] {
  const isBrief = (held: Holder, next: Holder | undefined) => !!next && next.day - held.day <= 1;
  const held: Holder[] = [];
  for (const entry of entries) {
    // The land went back, so its holder had it all along.
    if (held.at(-2)?.owner === entry.owner && isBrief(held[held.length - 1], entry)) held.pop();
    else held.push(entry);
  }
  return held
    .filter((holder, i) => {
      const next = held[i + 1];
      const isFirst = i === 0 && holder.day === start;
      return isFirst || !holder.isDayKnown || !isBrief(holder, next) || handsOn(holder, next);
    })
    .filter(({ owner }, i, all) => owner !== all[i - 1]?.owner);
}

/**
 * What a country won and lost since the start. Land that a present subject took
 * over is still the country's: the save has no subjects of the past.
 */
export function landHistory(
  { location, day, dayKnown, owner }: Tables["ownership"],
  country: number,
  /** The first day of the timeline */
  start: number,
  isSubject: (row: number) => boolean,
  recent: number,
): LandHistory {
  const land: PastLand[] = [];
  const given = new Map<number, Move>();
  const newly = new Set<number>();
  const counts: LandHistory["counts"] = [];
  let isDated = true;
  for (let first = 0, end = 0; first < location.length; first = end) {
    let isOurs = false;
    for (end = first; end < location.length && location[end] === location[first]; end++)
      isOurs ||= owner[end] === country;
    // Most land in the world is not, and this runs when any country's page opens.
    if (!isOurs) continue;
    const entries: Holder[] = [];
    for (let i = first; i < end; i++)
      entries.push({ day: day[i], isDayKnown: dayKnown[i] === 1, owner: owner[i] });
    const owners = holdersOf(
      entries,
      start,
      (holder, next) => holder.owner === country && isSubject(next.owner),
    );
    const changes: LandChange[] = [];
    let wasOwn = false;
    let has = false;
    let everHad = false;
    const isInRealm = (row: number) => row === country || (everHad && isSubject(row));
    owners.forEach(({ day, isDayKnown, owner }, i) => {
      const isOwn = owner === country;
      if (isOwn !== wasOwn) counts.push({ day, by: isOwn ? 1 : -1 });
      wasOwn = isOwn;
      everHad ||= isOwn;
      const gained = isInRealm(owner);
      const next = owners[i + 1];
      if (!isDayKnown && next && isInRealm(next.owner) !== gained) {
        // It came at an unknown time and was gone by `day`: only a loss by the
        // realm to the next owner has a day.
        has ||= gained;
        return;
      }
      if (gained === has) return;
      has = gained;
      const other = gained ? (owners[i - 1]?.owner ?? NONE) : owner;
      changes.push({ day, gained, isFirst: i === 0 && day === start, other });
    });
    if (!everHad) continue;
    land.push({ location: location[first], changes, owners });
    const now = owners[owners.length - 1];
    if (now.owner === country) {
      if (owners.some(({ day }) => day === NONE)) isDated = false;
      if (owners.findLast(({ day }) => day <= recent)?.owner !== country)
        newly.add(location[first]);
    } else if (has) addMove(given, now.owner, now.day);
  }
  return {
    land,
    given: [...given.values()],
    recent: isDated ? newly : null,
    counts: counts.sort((a, b) => a.day - b.day),
  };
}

/** The land that came and went on one day */
export interface LandDay {
  day: number;
  /** Location rows */
  locations: Set<number>;
  gained: number;
  lost: number;
  /** How many locations changed hands with each other country, the most first */
  others: [row: number, locations: number][];
}

/** Every day on which land changed hands, oldest first, then the day `NONE` */
export function landDays(land: readonly PastLand[]): LandDay[] {
  const all = land.flatMap(({ location, changes }) =>
    changes.filter(({ isFirst }) => !isFirst).map((change) => ({ location, ...change })),
  );
  return [...Map.groupBy(all, ({ day }) => day)]
    .map(([day, changes]) => {
      const gained = changes.filter((change) => change.gained).length;
      const others = [...Map.groupBy(changes, ({ other }) => other)];
      return {
        day,
        locations: new Set(changes.map(({ location }) => location)),
        gained,
        lost: changes.length - gained,
        others: others
          .map(([row, same]): [number, number] => [row, same.length])
          .sort((a, b) => b[1] - a[1]),
      };
    })
    .sort((a, b) => a.day - b.day);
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

/** How many locations there were each year from the day `start`, and on the last day */
export function locationsByYear(counts: LandHistory["counts"], start: number, lastDay: number) {
  const days: number[] = [];
  for (let day = start; day < lastDay; day += DAYS_PER_YEAR) days.push(day);
  days.push(lastDay);
  let next = 0;
  let count = 0;
  const values = days.map((day) => {
    for (; next < counts.length && counts[next].day <= day; next++) count += counts[next].by;
    return count;
  });
  return { days, values };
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
