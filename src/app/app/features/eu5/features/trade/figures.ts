import type { MarketGoodDetail, MarketRef } from "@/wasm/wasm_eu5";
import type { LedgerSide } from "../../panel";
import type { Scope, Tables } from "../../tables";
import {
  averagePrices,
  byCountry,
  landOf,
  marketsByCenter,
  NONE,
  rowsIn,
  sumBy,
} from "../../tables";
import { carriedOver } from "./flows";

export type TradeTables = Pick<Tables, "countries" | "locations" | "trade" | "countryGoods">;

/** A market of the save. Money is ducats of last month, at the market's own prices. */
export interface Market {
  row: number;
  /** By the name of its center */
  ref: MarketRef;
  /** The country row of its center's owner. Null where nobody owns it. */
  owner: number | null;
  bought: number;
  /** What was asked for by all but traders and construction, and what of it did not come */
  asked: number;
  short: number;
  output: number;
  /** The good row with the most output, or null in a market that makes nothing */
  main: number | null;
  /** With those on unowned land */
  people: number;
  locations: number;
}

/** A market that land of the scope belongs to. The other figures are of the whole market. */
export interface ScopeMarket extends Market {
  /** On the owned land of the scope in it, as every panel counts people */
  peopleHere: number;
  /** With unowned ones */
  locationsHere: number;
}

/** A good over several markets. Money is ducats of last month, at each market's own price. */
export interface Good {
  row: number;
  /** Units */
  made: number;
  output: number;
  /** Units, also those that traders and construction asked for */
  demanded: number;
  /** Units without theirs */
  asked: number;
  /** Units of `asked` that did not come */
  shortUnits: number;
  short: number;
  /** Supply over demand in the markets that have it */
  surplus: number;
  exports: number;
  imports: number;
  /** The market row that lacks most of it, in ducats, or null */
  mostShort: number | null;
  /**
   * What buyers paid for a unit on average, or null where nobody bought it. What is made
   * cheaply and not sold is not in it.
   */
  paid: number | null;
}

/** What a country makes and trades with. Money is ducats of last month. */
export interface CountryTrade {
  row: number;
  /** Of all its land, at the world's average price of each good. 0 in a save that does not record it. */
  output: number;
  main: number | null;
  advantage: number;
  capacity: number;
  /** Of all its trades after their costs, in every market. 0 in a save that does not record it. */
  profit: number;
  /** Ducats of the goods that its traders moved, at the price where they were bought */
  carried: number;
  /** In the scope */
  locations: number;
}

/** What a country made of one good last month, in units. The peasants' part is an estimate. */
export const madeBy = ({ rgo, buildings, base }: Tables["countryGoods"], i: number) =>
  rgo[i] + buildings[i] + base[i];

/** Keeps the key with the largest value seen. */
function largest(size: number) {
  const best = new Float64Array(size);
  const keys = Array.from({ length: size }, (): number | null => null);
  return {
    keys,
    see(row: number, key: number, value: number) {
      if (value > best[row]) {
        best[row] = value;
        keys[row] = key;
      }
    },
  };
}

function marketsOf({ trade, locations }: Pick<TradeTables, "trade" | "locations">): Market[] {
  const markets = marketsByCenter({ trade, locations }).map((ref, row): Market => {
    const owner = locations.owner[trade.center[row]] ?? NONE;
    return {
      row,
      ref,
      owner: owner === NONE ? null : owner,
      bought: 0,
      asked: 0,
      short: 0,
      output: 0,
      main: null,
      people: 0,
      locations: 0,
    };
  });
  const main = largest(markets.length);
  trade.market.forEach((row, i) => {
    const market = markets[row];
    const price = trade.price[i];
    const output = trade.made[i] * price;
    market.bought += trade.taken[i] * price;
    market.asked += trade.asked[i] * price;
    market.short += trade.short[i] * price;
    market.output += output;
    main.see(row, trade.good[i], output);
  });
  locations.market.forEach((row, location) => {
    const market = markets[row];
    if (!market) return;
    market.people += locations.people[location];
    market.locations += 1;
  });
  return markets.map((market) => ({ ...market, main: main.keys[market.row] }));
}

/** The markets that the land of the scope belongs to, those with the most people on it first */
export function marketsIn(
  markets: readonly Market[],
  { market, owner, people }: Pick<Tables["locations"], "market" | "owner" | "people">,
  scope: Scope,
): ScopeMarket[] {
  const inside = rowsIn(scope);
  const owned = inside.filter((row) => owner[row] !== NONE);
  const peopleHere = sumBy(owned, market, markets.length, people);
  const locationsHere = sumBy(
    inside,
    market,
    markets.length,
    new Uint8Array(market.length).fill(1),
  );
  return markets
    .map((row) => ({
      ...row,
      peopleHere: peopleHere[row.row],
      locationsHere: locationsHere[row.row],
    }))
    .filter(({ locationsHere }) => locationsHere > 0)
    .sort((a, b) => b.peopleHere - a.peopleHere || b.locationsHere - a.locationsHere);
}

/** A good in the market that lacks most of it, and how many markets lack it */
export interface Shortage extends Good {
  market: number;
  markets: number;
}

/** Less than this is not listed. In ducats */
const LEAST_SHORT = 0.05;

export const shortGoods = (trade: Tables["trade"], markets: readonly { row: number }[]): Good[] =>
  goodsOf(trade, markets).filter(({ short }) => short >= LEAST_SHORT);

/** What markets lack, where they are whole and their sum would be none of the scope */
export function worstShortages(trade: Tables["trade"], markets: readonly Market[]): Shortage[] {
  const all = markets.flatMap(({ row: market }) =>
    shortGoods(trade, [{ row: market }]).map((good) => ({ ...good, market })),
  );
  return [...Map.groupBy(all, ({ row }) => row).values()].map((group) => ({
    ...group.reduce((a, b) => (b.short > a.short ? b : a)),
    markets: group.length,
  }));
}

/** Every good, over these markets */
export function goodsOf(trade: Tables["trade"], markets: readonly { row: number }[]): Good[] {
  const inside = new Set(markets.map(({ row }) => row));
  const goods = trade.goods.map((_, row): Good => ({
    row,
    made: 0,
    output: 0,
    demanded: 0,
    asked: 0,
    shortUnits: 0,
    short: 0,
    surplus: 0,
    exports: 0,
    imports: 0,
    mostShort: null,
    paid: null,
  }));
  const most = largest(goods.length);
  const taken = new Float64Array(goods.length);
  const bought = new Float64Array(goods.length);
  trade.good.forEach((row, i) => {
    if (!inside.has(trade.market[i])) return;
    const good = goods[row];
    const price = trade.price[i];
    good.made += trade.made[i];
    good.output += trade.made[i] * price;
    good.demanded += trade.demand[i];
    good.asked += trade.asked[i];
    good.shortUnits += trade.short[i];
    good.short += trade.short[i] * price;
    good.surplus += Math.max(0, trade.supply[i] - trade.demand[i]) * price;
    good.exports += trade.exported[i] * price;
    good.imports += trade.imported[i] * price;
    most.see(row, trade.market[i], trade.short[i] * price);
    taken[row] += trade.taken[i];
    bought[row] += trade.taken[i] * price;
  });
  return goods.map((good) => ({
    ...good,
    mostShort: most.keys[good.row],
    paid: taken[good.row] > 0 ? bought[good.row] / taken[good.row] : null,
  }));
}

/** Every country, by its row */
export function countriesOf(
  { tables, scope, visited, average }: TradeModel,
  flows: Tables["flows"],
): CountryTrade[] {
  const { countries, locations, trade, countryGoods } = tables;
  const land = landOf({ countries, locations }, scope);
  const carried = carriedOver(trade, flows, visited, countries.refs.length);
  const rows = countries.refs.map((_, row): CountryTrade => ({
    row,
    output: 0,
    main: null,
    advantage: 0,
    capacity: 0,
    profit: countries.tradeBalance[row],
    carried: carried[row],
    locations: land.locations[row],
  }));
  const main = largest(rows.length);
  countryGoods.country.forEach((row, i) => {
    const good = countryGoods.good[i];
    const output = madeBy(countryGoods, i) * (average[good] ?? 0);
    rows[row].output += output;
    main.see(row, good, output);
  });
  const trading = new Set(visited.map(({ row }) => row));
  trade.merchantCountry.forEach((row, i) => {
    if (!trading.has(trade.merchantMarket[i])) return;
    rows[row].advantage += trade.merchantPower[i];
    rows[row].capacity += trade.merchantCapacity[i];
  });
  return rows.map((country) => ({ ...country, main: main.keys[country.row] }));
}

/** What every trade panel starts from */
export interface TradeModel {
  tables: TradeTables;
  scope: Scope;
  markets: Market[];
  /** From `marketsIn` */
  inScope: ScopeMarket[];
  /**
   * Whether the land of the scope can be a part of its markets: it was not picked
   * by market alone. A figure of a market is then none of the scope.
   */
  isPart: boolean;
  /** Whether the figures of `inScope` add up to something: to the scope, or to the one market that is there */
  addsUp: boolean;
  /**
   * The markets whose traders count: a country's are its own in every market, and
   * a selection of markets or locations asks for those in it.
   */
  visited: Market[];
  /** Each good over all markets of the world, by good row */
  world: Good[];
  /** The world's average price of each good by the units made */
  average: (number | null)[];
}

export function tradeModel(tables: TradeTables, scope: Scope): TradeModel {
  const markets = marketsOf(tables);
  const inScope = marketsIn(markets, tables.locations, scope);
  const isPart = scope.kind !== "world" && scope.kind !== "markets";
  return {
    tables,
    scope,
    markets,
    inScope,
    isPart,
    addsUp: !isPart || inScope.length < 2,
    visited: byCountry(scope) || scope.kind === "world" ? markets : inScope,
    world: goodsOf(tables.trade, markets),
    average: averagePrices(tables.trade, tables.trade.made),
  };
}

/** A good over the scope: what its countries made of it, or what its markets did. */
export interface GoodRow {
  row: number;
  output: number;
  units: number;
  surplus: number;
  /** The country row that makes most of it, or null */
  maker: number | null;
  /** What the buyers in the markets of the scope paid for a unit on average */
  paid: number | null;
}

/** The save records what a country makes as a whole, and not what each part of its land does. */
export const knowsMakers = ({ tables, scope }: TradeModel) =>
  tables.countryGoods.recorded && (scope.kind === "world" || byCountry(scope));

/**
 * What the countries of a filter make is from their own land, and not all that
 * their markets have. Without a record of it, their markets stand for them.
 */
export function goodRows(
  { tables: { countryGoods }, scope, average }: TradeModel,
  goods: readonly Good[],
): GoodRow[] {
  const countries = new Set(scope.countries);
  const units = new Float64Array(goods.length);
  const makers = goods.map(() => ({ country: null as number | null, units: 0 }));
  countryGoods.country.forEach((country, i) => {
    if (scope.kind !== "world" && !countries.has(country)) return;
    const good = countryGoods.good[i];
    const made = madeBy(countryGoods, i);
    units[good] += made;
    if (made > makers[good].units) makers[good] = { country, units: made };
  });
  const own = byCountry(scope) && countryGoods.recorded;
  return goods
    .map((good) => ({
      row: good.row,
      units: own ? units[good.row] : good.made,
      output: own ? units[good.row] * (average[good.row] ?? 0) : good.output,
      surplus: good.surplus,
      maker: makers[good.row].country,
      paid: good.paid,
    }))
    .filter(({ row, units }) => units > 0 || goods[row].demanded > 0);
}

/** A country and the units of a good that it made */
export interface Maker {
  row: number;
  made: number;
}

export function makersOf(
  { tables: { countryGoods, countries, locations }, scope }: TradeModel,
  good: number,
): Maker[] {
  const makers = countries.refs.map((_, row): Maker => ({ row, made: 0 }));
  countryGoods.good.forEach((row, i) => {
    if (row === good) makers[countryGoods.country[i]].made += madeBy(countryGoods, i);
  });
  // A filter keeps countries that are gone.
  const landed = new Set(locations.owner);
  const chosen = new Set(scope.countries.filter((row) => landed.has(row)));
  return makers.filter(({ row, made }) => (byCountry(scope) ? chosen.has(row) : made > 0));
}

/**
 * What made most of a good in the whole world, and its part of all that was made.
 * Null for a good that nobody makes, and in a save that does not record it.
 */
export function mainSource(
  { good: goods, made, madeRgo, madeBase, sourcesRecorded }: Tables["trade"],
  good: number,
): { name: string; part: number } | null {
  let all = 0;
  let rgo = 0;
  let base = 0;
  goods.forEach((row, i) => {
    if (row !== good) return;
    all += made[i];
    rgo += madeRgo[i];
    base += madeBase[i];
  });
  if (!sourcesRecorded || all === 0) return null;
  const [name, units] = [
    ["RGOs", rgo] as const,
    ["base output", base] as const,
    ["buildings", all - rgo - base] as const,
  ].reduce((a, b) => (b[1] > a[1] ? b : a));
  return { name, part: units / all };
}

/** A market that makes a good or asks for it, in units of last month */
export interface Trader {
  row: number;
  made: number;
  /** By all but traders and construction */
  asked: number;
  /** What did not come of all that was asked for, except by traders and construction */
  short: number;
  /** What is asked for beyond what is made here, before trade */
  deficit: number;
  /** What is made here beyond what is asked for, before trade. A market that sold it can still be short. */
  surplus: number;
  price: number;
}

/** Fewer units than this read as none. */
const TRACE = 0.05;

/** The markets with a price for a good that do not make just what they ask for */
export function tradersOf(
  {
    market,
    good: goods,
    made,
    asked,
    short,
    price,
  }: Pick<Tables["trade"], "market" | "good" | "made" | "asked" | "short" | "price">,
  good: number,
): Trader[] {
  const units = (value: number) => (value < TRACE ? 0 : value);
  return [...goods.keys()]
    .filter((i) => goods[i] === good && price[i] > 0)
    .map((i) => ({
      row: market[i],
      made: made[i],
      asked: asked[i],
      short: units(short[i]),
      deficit: units(asked[i] - made[i]),
      surplus: units(made[i] - asked[i]),
      price: price[i],
    }))
    .filter(({ deficit, surplus }) => deficit > 0 || surplus > 0);
}

/** What the save's kinds of supply and demand are called */
const SELLERS: Record<string, string> = {
  Production: "Local output",
  Trade: "Imports",
  BurgherTrades: "Burgher trades",
};
export const BUYERS: Record<string, string> = {
  Building: "Buildings",
  Trade: "Export orders",
  BurgherTrades: "Burgher trades",
  Units: "Army and navy",
  Temporary: "Events",
  Consumption: "Government",
};

export interface Missed {
  /** The place in the save's list of buyers */
  row: number;
  name: string;
  units: number;
  demand: number;
}

/** What each kind of buyer asked for and did not get, traders and construction too */
export function missedBy({
  demanded,
  taken,
}: Pick<MarketGoodDetail, "demanded" | "taken">): Missed[] {
  return demanded
    .map(({ category, amount }, row) => ({
      row,
      name: BUYERS[category] ?? category,
      units: amount - (taken.find((entry) => entry.category === category)?.amount ?? 0),
      demand: amount,
    }))
    .filter(({ units }) => units >= 0.05);
}

/** What was made here by source where the save has it, then what came from elsewhere */
export function supplySide(
  trade: Pick<
    Tables["trade"],
    "sourcesRecorded" | "supply" | "madeRgo" | "madeBuildings" | "madeBase"
  >,
  cell: number,
  supplied: MarketGoodDetail["supplied"],
): LedgerSide {
  const kinds = supplied
    .filter(({ category }) => !trade.sourcesRecorded || category !== "Production")
    .map(({ category, amount }) => ({ label: SELLERS[category] ?? category, value: amount }));
  const made = trade.sourcesRecorded
    ? [
        { label: "RGOs", value: trade.madeRgo[cell] },
        { label: "Buildings", value: trade.madeBuildings[cell] },
        { label: "Base output", value: trade.madeBase[cell] },
      ]
    : [];
  return { title: "Supply", rows: [...made, ...kinds], total: trade.supply[cell] };
}

/** The first of each list, in turn, so that a chart has names at both ends. */
export function inTurn(...lists: readonly number[][]): number[] {
  const longest = Math.max(0, ...lists.map((list) => list.length));
  const turns = Array.from({ length: longest }, (_, i) => lists.flatMap((list) => list[i] ?? []));
  return [...new Set(turns.flat())];
}

/** The `count` rows with the most of `value`. A null is left out. */
export function leaders<R extends { row: number }>(
  rows: readonly R[],
  count: number,
  value: (row: R) => number | null,
): number[] {
  return rows
    .flatMap((row) => {
      const v = value(row);
      return v === null ? [] : { row: row.row, v };
    })
    .sort((a, b) => b.v - a.v)
    .slice(0, count)
    .map(({ row }) => row);
}

/**
 * A market's monthly prices from the first one that someone paid. The game fills the
 * months before that with the base price.
 */
export function sinceTraded(prices: readonly number[], base: number): number[] {
  const first = prices.findIndex((price) => Math.abs(price - base) > base * 1e-4);
  return first < 0 ? [] : prices.slice(first);
}
