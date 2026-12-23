import type { CountryRef } from "@/wasm/wasm_eu5";
import { NONE, landOf, rowsIn } from "../../tables";
import type { Scope, Tables } from "../../tables";
import { locationRows } from "./rows";
import type { LocationRow } from "./rows";

type LevelTables = Pick<Tables, "countries" | "locations" | "buildings">;

/** The building levels that a country owns. It can be a bank or an order without land. */
export interface OwnerRow {
  row: number;
  /** Absent for the owners that the save has no country for, which are one row */
  ref?: CountryRef;
  /** On its own land and on that of others */
  levels: number;
  home: number;
  abroad: number;
  /** Levels of others on its land; null without land, as the next two */
  foreign: number | null;
  people: number | null;
  /** Levels at home per 1M people */
  perMillion: number | null;
}

export interface KindRow {
  row: number;
  name: string;
  levels: number;
  abroad: number;
  /** People */
  workers: number;
}

export interface SiteRow extends LocationRow {
  /** Levels that the location's owner has there */
  levels: number;
  /** Levels of others */
  foreign: number;
}

/**
 * The rows of the buildings that a panel covers: all that its countries own,
 * wherever they stand. A selection that is no list of countries has those on its land.
 */
export function buildingsIn({ buildings }: LevelTables, scope: Scope): Uint32Array {
  if (scope.kind !== "players" && scope.kind !== "countries")
    return rowsIn(scope, buildings.location);
  const owners = new Set(scope.countries);
  return Uint32Array.from(buildings.owner.keys()).filter((row) => owners.has(buildings.owner[row]));
}

const isAbroad = ({ buildings, locations }: LevelTables, row: number) =>
  buildings.owner[row] !== locations.owner[buildings.location[row]];

/** The owners of `rows`; one row at the end for those without a country, if there are any */
export function ownerRows(tables: LevelTables, scope: Scope, rows: Uint32Array): OwnerRow[] {
  const { countries, locations, buildings } = tables;
  const size = countries.refs.length;
  const land = landOf(tables, scope);
  // The last place is for the owners that are not in the save.
  const home = new Float64Array(size + 1);
  const abroad = new Float64Array(size + 1);
  for (const row of rows)
    (isAbroad(tables, row) ? abroad : home)[Math.min(size, buildings.owner[row])] +=
      buildings.levels[row];

  const foreign = new Float64Array(size);
  for (const row of rowsIn(scope, buildings.location))
    if (isAbroad(tables, row))
      foreign[locations.owner[buildings.location[row]]] += buildings.levels[row];

  const owners: OwnerRow[] = [];
  for (let row = 0; row <= size; row++) {
    const levels = home[row] + abroad[row];
    if (levels === 0) continue;
    const landed = row < size && land.locations[row] > 0;
    const people = landed ? land.people[row] : null;
    owners.push({
      row: row < size ? row : NONE,
      ref: countries.refs[row],
      levels,
      home: home[row],
      abroad: abroad[row],
      foreign: landed ? foreign[row] : null,
      people,
      perMillion: people ? (home[row] / people) * 1e6 : null,
    });
  }
  return owners;
}

export function kindRows(tables: LevelTables, rows: Uint32Array): KindRow[] {
  const { buildings } = tables;
  const kinds = buildings.kinds.map((name, row): KindRow => ({
    row,
    name,
    levels: 0,
    abroad: 0,
    workers: 0,
  }));
  for (const row of rows) {
    const kind = kinds[buildings.kind[row]];
    kind.levels += buildings.levels[row];
    kind.workers += buildings.workers[row];
    if (isAbroad(tables, row)) kind.abroad += buildings.levels[row];
  }
  return kinds.filter((kind) => kind.levels > 0);
}

/** Every location in the scope with the levels that stand there */
export function siteRows(tables: LevelTables, scope: Scope): SiteRow[] {
  const { buildings, locations } = tables;
  const own = new Float64Array(locations.location.length);
  const foreign = new Float64Array(locations.location.length);
  buildings.location.forEach((location, row) => {
    (isAbroad(tables, row) ? foreign : own)[location] += buildings.levels[row];
  });
  return locationRows(tables, scope).map((location) => ({
    ...location,
    levels: own[location.row],
    foreign: foreign[location.row],
  }));
}
