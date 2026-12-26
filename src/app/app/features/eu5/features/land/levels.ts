import type { CountryRef } from "@/wasm/wasm_eu5";
import { NONE, landOf, rowsIn } from "../../tables";
import type { Scope, Tables } from "../../tables";
import { locationRows } from "./rows";
import type { LocationRow } from "./rows";

type LevelTables = Pick<Tables, "countries" | "locations" | "buildings">;

/** What a country has built on its own land */
export interface CountryLevels {
  row: number;
  ref: CountryRef;
  levels: number;
  people: number;
  perMillion: number | null;
}

export interface KindRow {
  row: number;
  name: string;
  levels: number;
  /** People */
  workers: number;
}

export interface SiteRow extends LocationRow {
  levels: number;
}

/** The rows of the buildings in the scope that belong to the owner of the land they stand on */
export function buildingsIn({ buildings, locations }: LevelTables, scope: Scope): Uint32Array {
  return rowsIn(scope, buildings.location).filter((row) => {
    const owner = locations.owner[buildings.location[row]];
    return owner !== NONE && buildings.owner[row] === owner;
  });
}

/** The levels in the scope that belong to another country than the land */
export function foreignLevels({ buildings, locations }: LevelTables, scope: Scope): number {
  let levels = 0;
  for (const row of rowsIn(scope, buildings.location)) {
    const owner = locations.owner[buildings.location[row]];
    if (owner !== NONE && buildings.owner[row] !== owner) levels += buildings.levels[row];
  }
  return levels;
}

/** The countries with levels in the world, or all with land in a filter */
export function countryRows(tables: LevelTables, scope: Scope, rows: Uint32Array): CountryLevels[] {
  const { countries, buildings } = tables;
  const { people, locations } = landOf(tables, scope);
  const levels = new Float64Array(countries.refs.length);
  for (const row of rows) levels[buildings.owner[row]] += buildings.levels[row];
  return countries.refs
    .map((ref, row) => ({
      row,
      ref,
      levels: levels[row],
      people: people[row],
      perMillion: people[row] ? (levels[row] / people[row]) * 1e6 : null,
    }))
    .filter(({ row, levels }) => (scope.kind === "world" ? levels : locations[row]) > 0);
}

export function kindRows({ buildings }: LevelTables, rows: Uint32Array): KindRow[] {
  const kinds = buildings.kinds.map((name, row): KindRow => ({ row, name, levels: 0, workers: 0 }));
  for (const row of rows) {
    const kind = kinds[buildings.kind[row]];
    kind.levels += buildings.levels[row];
    kind.workers += buildings.workers[row];
  }
  return kinds.filter((kind) => kind.levels > 0);
}

/** Every location in the scope with the levels of `rows` */
export function siteRows(tables: LevelTables, scope: Scope, rows: Uint32Array): SiteRow[] {
  const { buildings, locations } = tables;
  const levels = new Float64Array(locations.location.length);
  for (const row of rows) levels[buildings.location[row]] += buildings.levels[row];
  return locationRows(tables, scope).map((location) => ({
    ...location,
    levels: levels[location.row],
  }));
}
