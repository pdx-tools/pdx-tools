import type { CountryRef } from "@/wasm/wasm_eu5";
import { isWhole, landOf, NONE, POP_TYPES, worldBehind } from "../../tables";
import type { CountryLand, Scope, Tables } from "../../tables";
import { median } from "../../panel/scale";

/** A country with land in the scope */
export interface Country {
  row: number;
  ref: CountryRef;
  /** All of its land is in the scope, so that its income and its record fit its people. */
  whole: boolean;
  /** People on its land in the scope */
  people: number;
  /** People gained there in a year by births less deaths, at last month's rate */
  natural: number;
}

/** What a panel of people covers */
export interface View {
  scope: Scope;
  rows: Country[];
  land: CountryLand;
  people: number;
  locations: number;
}

export function viewOf(tables: Pick<Tables, "countries" | "locations">, scope: Scope): View {
  const { refs } = tables.countries;
  const land = landOf(tables, scope);
  const whole = isWhole(scope);
  const rows = refs.flatMap((ref, row) =>
    land.locations[row] === 0
      ? []
      : {
          row,
          ref,
          whole: whole(row),
          people: land.people[row],
          natural: land.natural[row],
        },
  );
  return {
    scope,
    rows,
    land,
    people: land.people.reduce((a, b) => a + b, 0),
    locations: land.locations.reduce((a, b) => a + b, 0),
  };
}

/** All countries, for a selection of them to stand before in a chart */
export function countriesBehind(tables: Pick<Tables, "countries" | "locations">, scope: Scope) {
  const world = worldBehind(tables.locations, scope);
  return world && viewOf(tables, world).rows;
}

/** The rows of owned land in the scope; with `countries`, only of theirs */
export function ownedLand(
  { owner }: Pick<Tables["locations"], "owner">,
  mask: Uint8Array | null,
  countries: ReadonlySet<number> | null,
): number[] {
  const rows: number[] = [];
  owner.forEach((country, row) => {
    if (country !== NONE && (!mask || mask[row]) && (!countries || countries.has(country)))
      rows.push(row);
  });
  return rows;
}

const LABORERS = POP_TYPES.indexOf("Laborers");

/** Laborers on the land in the scope, by country row */
export function laborersOf(
  { countries, locations, pops }: Pick<Tables, "countries" | "locations" | "pops">,
  scope: Scope,
): Float64Array {
  const laborers = new Float64Array(countries.id.length);
  for (let pop = 0; pop < pops.location.length; pop++) {
    const location = pops.location[pop];
    if (pops.kind[pop] === LABORERS && scope.mask[location])
      laborers[locations.owner[location]] += pops.people[pop];
  }
  return laborers;
}

/** The state religion of a country against what its people follow */
export interface Faith {
  /** Religion rows; null for a country without a state religion, or without other faiths */
  state: number | null;
  largestOther: number | null;
  /** People who do not follow the state religion; null without one */
  others: number | null;
}

export interface ReligionFigures {
  row: number;
  followers: number;
  /** Countries with this state religion, and the people on their land */
  countries: number;
  ruled: number;
  /** Followers in countries with another state religion */
  underOthers: number;
}

export function religionsOf(
  { countries, locations, pops }: Pick<Tables, "countries" | "locations" | "pops">,
  { scope, rows }: Pick<View, "scope" | "rows">,
): { faiths: Map<number, Faith>; religions: ReligionFigures[] } {
  const count = pops.religions.length;
  const followers = new Float64Array(countries.id.length * count);
  for (let pop = 0; pop < pops.location.length; pop++) {
    const location = pops.location[pop];
    if (scope.mask[location])
      followers[locations.owner[location] * count + pops.religion[pop]] += pops.people[pop];
  }

  const religions = pops.religions.map((_, row): ReligionFigures => ({
    row,
    followers: 0,
    countries: 0,
    ruled: 0,
    underOthers: 0,
  }));
  const faiths = new Map<number, Faith>();
  for (const { row, people } of rows) {
    const state = countries.stateReligion[row];
    const stated = state !== NONE;
    let largestOther: number | null = null;
    let most = 0;
    religions.forEach((figures, religion) => {
      const people = followers[row * count + religion];
      figures.followers += people;
      if (religion === state) return;
      if (stated) figures.underOthers += people;
      if (people > most) {
        most = people;
        largestOther = religion;
      }
    });
    if (stated) {
      religions[state].countries += 1;
      religions[state].ruled += people;
    }
    faiths.set(row, {
      state: stated ? state : null,
      largestOther,
      others: stated ? people - followers[row * count + state] : null,
    });
  }
  return { faiths, religions: religions.filter((r) => r.followers > 0 || r.countries > 0) };
}

export const LINES = 11;

/**
 * The state religions that have a line of their own among countries: those of
 * five or more, where most people of at least one follow another faith. Where
 * that is the case most often comes first in the choice, and the highest median
 * is on top.
 */
export function religionLines<S>(countries: readonly { state: S; share: number }[]): S[] {
  return [...Map.groupBy(countries, ({ state }) => state)]
    .map(([state, group]) => ({
      state,
      count: group.length,
      median: median(group.map(({ share }) => share)),
      foreign: group.filter(({ share }) => share > 0.5).length / group.length,
    }))
    .filter(({ count, foreign }) => count >= 5 && foreign > 0)
    .sort((a, b) => b.foreign - a.foreign)
    .slice(0, LINES)
    .sort((a, b) => b.median - a.median)
    .map(({ state }) => state);
}
