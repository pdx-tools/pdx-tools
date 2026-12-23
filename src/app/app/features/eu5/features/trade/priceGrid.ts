import type { Tables } from "../../tables";
import type { Good, Market, TradeModel } from "./figures";

const MARKETS = 30;
const GOODS = 16;
/** What a narrow panel shows of them */
const EARLY_MARKETS = 11;
const EARLY_GOODS = 12;
/** A good that fewer of the markets have says little of the others. */
const COVERED = 0.85;

export interface PriceGrid {
  /** Like beside like, from the own or else the largest one on. Markets near each other have like prices. */
  markets: Market[];
  /** Like beside like */
  goods: Good[];
  /** Those that wait for a wide panel */
  lateMarkets: ReadonlySet<Market>;
  lateGoods: ReadonlySet<Good>;
  /** A market's price of a good over what the world's buyers paid on average; null where there is no supply or no demand */
  ratio: (market: Market, good: Good) => number | null;
}

/** Prices by market and good, for those whose prices differ most. */
export function priceGrid(
  trade: Tables["trade"],
  markets: readonly Market[],
  world: readonly Good[],
  { paid, own, players }: Pick<TradeModel, "paid"> & { own: number | null; players: boolean },
): PriceGrid {
  const ratios = new Map<number, number>();
  const pair = (market: number, good: number) => market * trade.goods.length + good;
  trade.market.forEach((market, i) => {
    const mean = paid[trade.good[i]];
    if (mean && trade.supply[i] > 0 && trade.demand[i] > 0 && trade.price[i] > 0)
      ratios.set(pair(market, trade.good[i]), trade.price[i] / mean);
  });

  const byBought = markets.toSorted((a, b) => b.bought - a.bought);
  const mine = byBought.filter(({ row }) => row === own);
  // The largest market of each player comes in first, so that nobody is missing.
  const owners = new Set<number>();
  const firsts = byBought.filter(
    ({ owner }) => players && owner !== null && !owners.has(owner) && owners.add(owner),
  );
  const drawn = new Set([...new Set([...mine, ...firsts, ...byBought])].slice(0, MARKETS));
  const early = new Set([...new Set([...mine, ...byBought])].slice(0, EARLY_MARKETS));
  const rows = [...new Set([...mine, ...byBought])].filter((market) => drawn.has(market));

  const chosen = world
    .map((good) => {
      const logs = rows.map(({ row }) => Math.log2(ratios.get(pair(row, good.row)) ?? 1));
      const known = rows.filter(({ row }) => ratios.has(pair(row, good.row))).length;
      const spread = Math.sqrt(logs.reduce((sum, x) => sum + Math.min(1, x * x), 0) / (known || 1));
      // A small good counts for less, and a large one does not win by its size.
      return { good, logs, known, weight: spread * good.output ** 0.25 };
    })
    .filter(({ known, weight }) => weight > 0 && known >= rows.length * COVERED)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, GOODS);

  const lines = rows.map((market, i) => ({ market, logs: chosen.map(({ logs }) => logs[i]) }));
  return {
    markets: likeBesideLike(lines).map(({ market }) => market),
    goods: likeBesideLike(chosen).map(({ good }) => good),
    lateMarkets: new Set(rows.filter((market) => !early.has(market))),
    lateGoods: new Set(chosen.slice(EARLY_GOODS).map(({ good }) => good)),
    ratio: (market, good) => ratios.get(pair(market.row, good.row)) ?? null,
  };
}

/** From the first good or market on, the one whose prices are most like those of the last. */
function likeBesideLike<T extends { logs: number[] }>(all: readonly T[]): T[] {
  const left = all.map((one) => {
    const mean = one.logs.reduce((sum, x) => sum + x, 0) / one.logs.length;
    const parts = one.logs.map((x) => x - mean);
    const length = Math.hypot(...parts) || 1;
    return { one, parts: parts.map((x) => x / length) };
  });
  const ordered = left.splice(0, 1);
  while (left.length > 0) {
    const last = ordered[ordered.length - 1].parts;
    const likeness = left.map(({ parts }) => parts.reduce((sum, x, i) => sum + x * last[i], 0));
    ordered.push(...left.splice(likeness.indexOf(Math.max(...likeness)), 1));
  }
  return ordered.map(({ one }) => one);
}
