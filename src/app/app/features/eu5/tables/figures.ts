import type { MarketRef } from "@/wasm/wasm_eu5";
import { LOCATION_RANKS, PART_KINDS, POP_TYPES } from "./types";
import type { Scope, Tables } from "./types";

/** All land of the save, whatever is selected */
export const worldScope = ({ location }: Tables["locations"]): Scope => ({
  kind: "world",
  countries: new Uint32Array(),
  mask: new Uint8Array(location.length).fill(1),
  partKind: new Uint8Array(),
  partId: new Uint32Array(),
  partRow: new Uint32Array(),
  partExcluded: new Uint8Array(),
});

/** Whether the scope is a list of countries, so that what they make is theirs and not their markets' */
export const byCountry = ({ kind }: Pick<Scope, "kind">) =>
  kind === "players" || kind === "countries";

/**
 * Whether a panel shows its scope as the world, and not as what the reader picked
 * out of it. The world without France is no pick of all the other countries. What
 * the figures are of is the `kind`.
 */
export const showsWorld = ({ kind, partKind }: Pick<Scope, "kind" | "partKind">) =>
  kind === "world" || partKind.includes(PART_KINDS.indexOf("world"));

/** The world, for a chart to set a selection against; none where the world itself shows */
export const worldBehind = (locations: Tables["locations"], scope: Scope) =>
  showsWorld(scope) ? undefined : worldScope(locations);

/** Whether all land of a country is in the scope, so that its income and its record fit its people there */
export function isWhole({ kind, countries }: Pick<Scope, "kind" | "countries">) {
  const whole = new Set(countries);
  return (country: number) => kind === "world" || whole.has(country);
}

/**
 * The rows of land, pops or buildings that are in the scope. `location` is the
 * location row of each; without it, the rows are the locations themselves.
 */
export function rowsIn(scope: Scope, location?: ArrayLike<number>): Uint32Array {
  const rows: number[] = [];
  const size = location?.length ?? scope.mask.length;
  for (let row = 0; row < size; row++) {
    if (scope.mask[location ? location[row] : row]) rows.push(row);
  }
  return Uint32Array.from(rows);
}

/**
 * Adds up `value` over `rows` (null: every row) into one sum for each of the
 * `size` rows that `by` refers to. A row that refers to nothing is left out,
 * because a typed array ignores a write past its end.
 */
export function sumBy(
  rows: ArrayLike<number> | null,
  by: ArrayLike<number>,
  size: number,
  value: ArrayLike<number>,
): Float64Array {
  const sums = new Float64Array(size);
  const count = rows?.length ?? by.length;
  for (let i = 0; i < count; i++) {
    const row = rows ? rows[i] : i;
    sums[by[row]] += value[row];
  }
  return sums;
}

/** The markets by the names of their centers, for a place whose title says "market": "Kraków" and not "Kraków Market" */
export const marketsByCenter = ({
  trade: { markets, center },
  locations: { names },
}: Pick<Tables, "trade" | "locations">): MarketRef[] =>
  markets.map((ref, row) => ({
    ...ref,
    market: { ...ref.market, name: names[center[row]] ?? ref.market.name },
  }));

/** Sums over each country's land in the scope, by country row. */
export type CountryLand = Record<
  | "locations"
  | "people"
  /** People in towns, cities and megalopolises */
  | "urban"
  | "development"
  /** Development times control */
  | "effective"
  /** Tax base in ducats at full control */
  | "wealth"
  /** Tax base in ducats */
  | "taxBase"
  /** Levels of raw material production */
  | "rgo"
  /** People gained in a year by births less deaths, at last month's rate */
  | "natural",
  Float64Array
>;

export function landOf(
  { countries, locations }: Pick<Tables, "countries" | "locations">,
  scope: Scope,
): CountryLand {
  const size = countries.id.length;
  const sums = () => new Float64Array(size);
  const land: CountryLand = {
    locations: sums(),
    people: sums(),
    urban: sums(),
    development: sums(),
    effective: sums(),
    wealth: sums(),
    taxBase: sums(),
    rgo: sums(),
    natural: sums(),
  };
  for (let row = 0; row < locations.location.length; row++) {
    const owner = locations.owner[row];
    if (!scope.mask[row] || owner >= size) continue;
    const rank = locations.rank[row];
    land.locations[owner] += 1;
    land.people[owner] += locations.people[row];
    if (rank >= 1 && rank <= 3) land.urban[owner] += locations.people[row];
    land.development[owner] += locations.development[row];
    land.effective[owner] += effectiveDevelopment(locations, row);
    land.wealth[owner] += locations.possibleTax[row];
    land.taxBase[owner] += locations.tax[row];
    land.rgo[owner] += locations.rgoLevel[row];
    land.natural[owner] += locations.natural[row];
  }
  return land;
}

/** The development of a location that its owner controls */
export const effectiveDevelopment = (locations: Tables["locations"], row: number) =>
  locations.control[row] * locations.development[row];

/**
 * The place of a row, 1 for the highest value, among the rows that have one.
 * Equal ones share it. Null for a row whose value is zero.
 */
export function rankOf(
  values: ArrayLike<number>,
  row: number,
): { rank: number; of: number } | null {
  const own = values[row];
  if (!own) return null;
  let of = 0;
  let above = 0;
  for (let i = 0; i < values.length; i++) {
    if (!values[i]) continue;
    of++;
    if (values[i] > own) above++;
  }
  return { rank: above + 1, of };
}

/** People of one pop type, religion or culture */
export interface PopGroup {
  /** Its value in the column */
  row: number;
  people: number;
  /** People who can read */
  literate: number;
  /** The locations where they are more than any other group */
  locations: number;
  /** People by pop type */
  kinds: Float64Array;
}

/** The people of the locations that `isIn` takes, by one column of their pops, the most first */
export function popGroups(
  pops: Tables["pops"],
  column: "kind" | "religion" | "culture",
  isIn: (location: number) => boolean,
): PopGroup[] {
  const groups = new Map<number, PopGroup>();
  // The pops of a location stand together, so it is judged when the next one begins.
  let here = -1;
  const inside = new Map<PopGroup, number>();
  const judge = () => {
    let lead: PopGroup | undefined;
    let most = 0;
    for (const [group, people] of inside) if (people > most) [lead, most] = [group, people];
    if (lead) lead.locations++;
    inside.clear();
  };
  pops.location.forEach((location, pop) => {
    const row = pops[column][pop];
    const people = pops.people[pop];
    if (!isIn(location) || (column === "kind" && row >= POP_TYPES.length)) return;
    let group = groups.get(row);
    if (!group) {
      const kinds = new Float64Array(POP_TYPES.length);
      group = { row, people: 0, literate: 0, locations: 0, kinds };
      groups.set(row, group);
    }
    group.people += people;
    group.literate += (people * pops.literacy[pop]) / 100;
    group.kinds[pops.kind[pop]] += people;
    if (location !== here) judge();
    here = location;
    inside.set(group, (inside.get(group) ?? 0) + people);
  });
  judge();
  return [...groups.values()].sort((a, b) => b.people - a.people);
}

/** The locations that `isIn` takes, by their row in `LOCATION_RANKS`, without the ranks that none has */
export function settlementsOf(
  { rank, people }: Pick<Tables["locations"], "rank" | "people">,
  isIn: (location: number) => boolean,
): { row: number; people: number; locations: number }[] {
  const rows = LOCATION_RANKS.map((_, row) => ({ row, people: 0, locations: 0 }));
  rank.forEach((of, location) => {
    const row = rows[of];
    if (!row || !isIn(location)) return;
    row.people += people[location];
    row.locations += 1;
  });
  return rows.filter(({ locations }) => locations > 0);
}

/**
 * The average price of each good over all markets of the world, in ducats, where
 * each counts by its `units`: those made there for the worth of an output, or
 * those bought there for what buyers paid. Null for a good without any.
 */
export function averagePrices(
  { goods, good, price }: Pick<Tables["trade"], "goods" | "good" | "price">,
  units: ArrayLike<number>,
): (number | null)[] {
  const all = sumBy(null, good, goods.length, units);
  const ducats = sumBy(
    null,
    good,
    goods.length,
    Array.from(units, (units, cell) => units * price[cell]),
  );
  return goods.map((_, row) => (all[row] > 0 ? ducats[row] / all[row] : null));
}
