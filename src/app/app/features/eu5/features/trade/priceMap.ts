import { useEffect } from "react";
import { create } from "zustand";
import type { OverlayTable } from "@/wasm/wasm_eu5";
import { useEu5Engine, useEu5MapMode } from "../../store";
import { usePanelNav } from "@/components/panel/nav";
import type { Trader, TradeModel } from "./figures";

type Rgb = [number, number, number];
const CHEAP: Rgb = [16, 88, 160];
const AVERAGE: Rgb = [245, 242, 232];
const DEAR: Rgb = [168, 74, 18];

/** As in the grid of prices, half the average is as strong as double, and what is past them has no more. */
function toneOf(ratio: number): Rgb {
  const by = Math.max(-1, Math.min(1, Math.log2(ratio)));
  const end = by < 0 ? CHEAP : DEAR;
  return AVERAGE.map((from, i) => Math.round(from + (end[i] - from) * Math.abs(by))) as Rgb;
}
const packed = ([r, g, b]: Rgb) => ((255 << 24) | (r << 16) | (g << 8) | b) >>> 0;
const css = (rgb: Rgb) => `rgb(${rgb.join(", ")})`;

export const PRICE_RAMP = `linear-gradient(90deg, ${[CHEAP, AVERAGE, DEAR].map(css).join(", ")})`;
/** The color of a price over the average paid, as on the map */
export const priceTone = (ratio: number) => css(toneOf(ratio));

/** The good whose price the map shows */
export interface PricedGood {
  name: string;
  /** What the world's buyers paid for it on average */
  average: number;
  /** By the market's key, without those that have no part in its trade */
  prices: ReadonlyMap<number, number>;
  /** Goes back to the map of the markets, and to the panel's first page */
  leave: () => void;
}
export const usePricedGood = create<PricedGood | null>()(() => null);

/** The rows of each table on a picture of the map */
const ROWS = 10;

/** Shows the price of a good on the map in the Markets mode, for as long as its page is open. */
export function usePriceMap(
  { tables: { trade }, markets, world }: TradeModel,
  good: number,
  /** In the whole world */
  traders: readonly Trader[],
  /** Those in the scope, which a picture lists */
  inScope: readonly Trader[],
) {
  const { commands } = useEu5Engine();
  const { popTo } = usePanelNav();
  const isMarkets = useEu5MapMode() === "markets";
  const { name } = trade.goods[good];
  const average = world[good].paid;
  useEffect(() => {
    if (!isMarkets || !average) return;
    const tableOf = (title: string, units: (trader: Trader) => number): OverlayTable => ({
      title,
      headers: ["Market", "Units", "Price"],
      rows: inScope
        .filter((trader) => units(trader) > 0)
        .sort((a, b) => units(b) - units(a))
        .slice(0, ROWS)
        .map((trader) => [
          { type: "text", value: markets[trader.row].ref.market.name },
          { type: "float", value: { value: units(trader), decimals: 1 } },
          { type: "float", value: { value: trader.price, decimals: 2 } },
        ]),
    });
    void commands.toneMarkets({
      markets: Uint32Array.from(traders, ({ row }) => trade.markets[row].market.key),
      colors: Uint32Array.from(traders, ({ price }) => packed(toneOf(price / average))),
      caption: {
        title: `${name} price`,
        body: {
          leftTable: tableOf("Deficit", ({ deficit }) => deficit),
          rightTable: tableOf("Surplus", ({ surplus }) => surplus),
          maxRows: ROWS,
        },
      },
    });
    const prices = new Map(traders.map(({ row, price }) => [trade.markets[row].market.key, price]));
    usePricedGood.setState({ name, average, prices, leave: () => popTo(0) }, true);
    return () => {
      void commands.toneMarkets(null);
      usePricedGood.setState(null, true);
    };
  }, [commands, popTo, isMarkets, trade, markets, name, average, traders, inScope]);
}
