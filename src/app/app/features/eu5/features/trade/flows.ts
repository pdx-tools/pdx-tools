import type { Tables } from "../../tables";

type Trade = Tables["trade"];
type Flows = Tables["flows"];

/** The price of a good in a market, by their rows. Null where the save has none. */
export function pricesOf({ goods, market, good, price }: Trade) {
  const prices = new Map<number, number>();
  market.forEach((row, i) => prices.set(row * goods.length + good[i], price[i]));
  return (market: number, good: number) => prices.get(market * goods.length + good) || null;
}

/** A market that another one trades with. Money is ducats of last month at the other one's prices. */
export interface Partner {
  /** Its market row */
  row: number;
  /** What went there */
  exports: number;
  /** What came from there */
  imports: number;
  /** The good rows with most ducats each way, or null */
  mainExport: number | null;
  mainImport: number | null;
}

export function partnersOf(trade: Trade, flows: Flows, market: number): Partner[] {
  const price = pricesOf(trade);
  const partners = new Map<
    number,
    { exports: Map<number, number>; imports: Map<number, number> }
  >();
  flows.units.forEach((units, i) => {
    const isExport = flows.from[i] === market;
    if (!isExport && flows.to[i] !== market) return;
    const row = isExport ? flows.to[i] : flows.from[i];
    let partner = partners.get(row);
    if (!partner) partners.set(row, (partner = { exports: new Map(), imports: new Map() }));
    const goods = isExport ? partner.exports : partner.imports;
    const good = flows.good[i];
    goods.set(good, (goods.get(good) ?? 0) + units * (price(market, good) ?? 0));
  });
  const sum = (goods: Map<number, number>) => [...goods.values()].reduce((a, b) => a + b, 0);
  const main = (goods: Map<number, number>) =>
    [...goods].reduce<[number | null, number]>((a, b) => (b[1] > a[1] ? b : a), [null, 0])[0];
  return [...partners].map(([row, { exports, imports }]) => ({
    row,
    exports: sum(exports),
    imports: sum(imports),
    mainExport: main(exports),
    mainImport: main(imports),
  }));
}

/** Units of one good that a market got from another, or sent there */
export interface GoodFlow {
  /** Row of the other market */
  row: number;
  units: number;
  /** In the other market, in ducats. Null where it does not have the good. */
  price: number | null;
}

export function goodFlows(
  trade: Trade,
  flows: Flows,
  market: number,
  good: number,
): { imports: GoodFlow[]; exports: GoodFlow[] } {
  const price = pricesOf(trade);
  const along = (here: ArrayLike<number>, there: ArrayLike<number>) => {
    const units = new Map<number, number>();
    flows.units.forEach((sent, i) => {
      if (flows.good[i] === good && here[i] === market)
        units.set(there[i], (units.get(there[i]) ?? 0) + sent);
    });
    return [...units].map(([row, units]) => ({ row, units, price: price(row, good) }));
  };
  return { imports: along(flows.to, flows.from), exports: along(flows.from, flows.to) };
}

/**
 * Ducats of the goods that each country's traders moved last month, by country
 * row. In one market both what they brought and what they took counts, at its
 * prices.
 */
export function carriedIn(trade: Trade, flows: Flows, market: number, size: number): Float64Array {
  const price = pricesOf(trade);
  const carried = new Float64Array(size);
  flows.units.forEach((units, i) => {
    if (flows.from[i] === market || flows.to[i] === market)
      carried[flows.country[i]] += units * (price(market, flows.good[i]) ?? 0);
  });
  return carried;
}

/** The same over several markets: each trade counts once, at the price where the goods were bought. */
export function carriedOver(
  trade: Trade,
  flows: Flows,
  markets: readonly { row: number }[],
  size: number,
): Float64Array {
  const price = pricesOf(trade);
  const inside = new Set(markets.map(({ row }) => row));
  const carried = new Float64Array(size);
  flows.units.forEach((units, i) => {
    if (inside.has(flows.from[i]) || inside.has(flows.to[i]))
      carried[flows.country[i]] += units * (price(flows.from[i], flows.good[i]) ?? 0);
  });
  return carried;
}
