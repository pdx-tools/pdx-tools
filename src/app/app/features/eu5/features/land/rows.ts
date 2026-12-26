import type { CountryRef } from "@/wasm/wasm_eu5";
import { effectiveDevelopment, landOf } from "../../tables";
import type { CountryLand, Scope, Tables } from "../../tables";
import { developmentOf, gap, lost } from "./measures";
import type { Land } from "./measures";

/** The land of a country that is in the scope */
export interface CountryRow extends Land {
  row: number;
  ref: CountryRef;
  locations: number;
}

export interface LocationRow extends Land {
  row: number;
  owner: number;
  control: number;
}

type LandTables = Pick<Tables, "countries" | "locations">;

/** The countries with land in the scope */
export function countryRows(tables: LandTables, scope: Scope): CountryRow[] {
  const { refs } = tables.countries;
  const land = landOf(tables, scope);
  return refs.flatMap((ref, row) => {
    return land.locations[row] === 0
      ? []
      : { row, ref, locations: land.locations[row], ...landIn(land, row) };
  });
}

/** The figures of one country */
export function landIn(land: CountryLand, row: number): Land {
  const development = land.development[row];
  const effective = land.effective[row];
  return {
    people: land.people[row],
    development,
    effective,
    control: development > 0 ? effective / development : null,
    wealth: land.wealth[row],
    taxBase: land.taxBase[row],
  };
}

/** The figures of one location */
export const landAt = (locations: Tables["locations"], row: number) =>
  ({
    people: locations.people[row],
    development: locations.development[row],
    effective: effectiveDevelopment(locations, row),
    control: locations.control[row],
    wealth: locations.possibleTax[row],
    taxBase: locations.tax[row],
  }) satisfies Land;

/** The locations in the scope that a country owns */
export function locationRows({ countries, locations }: LandTables, scope: Scope): LocationRow[] {
  const rows: LocationRow[] = [];
  locations.owner.forEach((owner, row) => {
    if (!scope.mask[row] || owner >= countries.refs.length) return;
    rows.push({ row, owner, ...landAt(locations, row) });
  });
  return rows;
}

export const total = <R>(rows: readonly R[], value: (row: R) => number) =>
  rows.reduce((sum, row) => sum + value(row), 0);

/** The part of all wealth that the richest tenth of the locations has */
function richestShare(locations: readonly LocationRow[]): number | null {
  const wealth = locations.map((l) => l.wealth).sort((a, b) => b - a);
  const all = wealth.reduce((sum, w) => sum + w, 0);
  const richest = wealth.slice(0, Math.ceil(wealth.length / 10));
  return all > 0 ? richest.reduce((sum, w) => sum + w, 0) / all : null;
}

/** What the land of a panel adds up to */
export interface LandFigures {
  locations: number;
  development: number;
  effective: number;
  lost: number;
  wealth: number;
  gap: number;
  /** From `richestShare` */
  richest: number | null;
}

export const landFigures = (
  countries: readonly CountryRow[],
  locations: readonly LocationRow[],
): LandFigures => ({
  locations: locations.length,
  development: total(countries, developmentOf),
  effective: total(countries, (c) => c.effective),
  lost: total(countries, lost),
  wealth: total(countries, (c) => c.wealth),
  gap: total(countries, gap),
  richest: richestShare(locations),
});

/** Which of `count` equal steps of control holds this one. Full control is in the last. */
export const controlStep = (control: number, count: number) =>
  // A stored 0.7 is a little less than that.
  Math.min(count - 1, Math.floor(control * count + 1e-6));

/** Development in each tenth of control, from the least control up, of each of `size` country rows */
export function developmentByControl(locations: readonly LocationRow[], size: number): number[][] {
  const tenths = Array.from({ length: size }, () => Array.from({ length: 10 }, () => 0));
  for (const { owner, control, development } of locations)
    tenths[owner][controlStep(control, 10)] += development;
  return tenths;
}

/** The countries of a narrowed set that the grid has room for */
const NARROWED_ROWS = 13;

/**
 * The rows of the grid: those that lose the most, and the own one. A drag that
 * took only some of these leaves them all, and any other brings the countries
 * that it took.
 */
export function gridRows(
  countries: readonly CountryRow[],
  first: number,
  own: number | null,
  narrowed: ReadonlySet<number> | undefined,
): CountryRow[] {
  const order = countries.toSorted((a, b) => lost(b) - lost(a));
  const usual = order.filter((c, i) => i < first || c.row === own);
  const drawn = new Set(usual.map(({ row }) => row));
  const rows =
    !narrowed || [...narrowed].every((row) => drawn.has(row))
      ? usual
      : order.filter((c) => narrowed.has(c.row)).slice(0, NARROWED_ROWS);
  return rows.toSorted((a, b) => (b.control ?? 0) - (a.control ?? 0));
}
