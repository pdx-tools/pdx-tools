import type * as wasm from "@/wasm/wasm_eu5";

/** A table of the save, copied out of wasm. */
export type Columns<T> = Omit<T, "free" | typeof Symbol.dispose>;

/**
 * The columnar tables of the open save. `src/eu5app/src/tables.rs` says what
 * each column is, in which unit. A row is an index into the columns of a table,
 * and it stays the same for as long as the save is open. A day is a `dayNumber`.
 */
export type Tables = {
  countries: Columns<wasm.Eu5CountryTable>;
  locations: Columns<wasm.Eu5LocationTable>;
  /** Large: a row per pop */
  pops: Columns<wasm.Eu5PopTable>;
  /** Large: a row per building */
  buildings: Columns<wasm.Eu5BuildingTable>;
  trade: Columns<wasm.Eu5TradeTable>;
  countryGoods: Columns<wasm.Eu5CountryGoodsTable>;
  records: Columns<wasm.Eu5RecordTable>;
  ownership: Columns<wasm.Eu5OwnershipTable>;
  /** Why the number of people changed last month: a row for each of `locations` */
  populationChange: Columns<wasm.Eu5PopulationChangeTable>;
  /** Large: a row per trade */
  flows: Columns<wasm.Eu5FlowTable>;
  /** The latest first */
  wars: wasm.War[];
  hegemons: wasm.Hegemon[];
};
export type TableName = keyof Tables;

/** The filter's parts, and its land as rows. `mask` has a 1 for each location row in it. */
export type Scope = Columns<wasm.Eu5Scope>;

/**
 * A row that is not there, such as the owner of unowned land. In
 * `ownership.day`, a change that the save does not date. A narrow column has 255
 * or 65535 in its place.
 */
export const NONE = 0xffffffff;
/**
 * In `ownership.owner` and `locations.previousOwner`, a country that the save has no record of.
 * The rows of those that are gone go on after `countries.refs`, in `countries.former`.
 */
export const UNKNOWN = NONE - 1;
/** `scope.partKind` is an index into these. */
export const PART_KINDS = ["world", "players", "country", "market", "location"] as const;
/** A pop's `kind` is an index into these. */
export const POP_TYPES = [
  "Peasants",
  "Laborers",
  "Burghers",
  "Nobles",
  "Clergy",
  "Soldiers",
  "Slaves",
  "Tribesmen",
] as const;

/** `countries.estateTax` has a value for each of these, country by country. */
export const ESTATES = [
  "Nobles",
  "Clergy",
  "Burghers",
  "Commoners",
  "Dhimmi",
  "Tribes",
  "Cossacks",
] as const;

/** A location's `rank` is an index into these. */
export const LOCATION_RANKS = ["Rural", "Town", "City", "Megalopolis"] as const;
