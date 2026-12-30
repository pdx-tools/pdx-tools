import { useMemo } from "react";
import type { MarketRef } from "@/wasm/wasm_eu5";
import { figure } from "@/components/panel/forms";
import { NameLink, Swatch } from "@/components/panel/names";
import { marketColumn, useOpen } from "../../panel";
import type { Column } from "@/components/panel/DataTable";
import type { Total } from "@/components/panel/Panel";
import { Eu5Icon } from "../../components/icons/Eu5Icon";
import { useScope, useTables } from "../../tables";
import { tradeModel } from "./figures";
import type { Good, Market, TradeModel } from "./figures";

/** What unmet demand leaves out */
export const SHORT = "Excludes orders by traders and for construction.";

/** The figures of the save under the selection, or undefined until they are read */
export function useTrade(): TradeModel | undefined {
  const tables = useTables("countries", "locations", "trade", "countryGoods");
  const scope = useScope();
  return useMemo(() => (tables && scope ? tradeModel(tables, scope) : undefined), [tables, scope]);
}

/** The largest market of a country */
export function largestMarket(markets: readonly Market[], country: number | null): number | null {
  if (country === null) return null;
  const own = markets.filter(({ owner }) => owner === country);
  return own.length === 0 ? null : own.reduce((a, b) => (b.bought > a.bought ? b : a)).row;
}

/** Beside the totals: how many markets a filter reaches into, whose figures are of all their land */
export const reachOf = ({ isPart, inScope: { length } }: TradeModel): Total[] =>
  isPart
    ? [
        {
          label: `${length === 1 ? "market" : "markets"}, shown whole`,
          value: length,
          form: "count",
        },
      ]
    : [];

/** A part of a whole, or null without either */
export const share = (part: number | null, whole: number) =>
  part !== null && whole > 0 ? part / whole : null;

/** Beside a panel's name: what is short, and the `part` of the demand that it is */
export const shortTotal = (ducats: number, part: number | null): Total => ({
  label: `ducats of unmet demand${part === null ? "" : `, ${figure(part, "percent")}`}`,
  value: ducats,
  form: "amount",
});

/** Markets, which open with their price and flows of `good` */
export const marketGoodColumn = <R extends { row: number }>(
  markets: readonly Market[],
  good: number,
  head: Pick<Column<R>, "head" | "unit" | "help">,
  /** The color of a market on the map, where that is not its own */
  color?: (row: R) => string,
): Column<R> => ({
  ...marketColumn(markets, head),
  cell: (row) => (
    <MarketGoodName market={markets[row.row].ref} row={row.row} good={good} color={color?.(row)} />
  ),
});

function MarketGoodName({
  market,
  row,
  good,
  color = market.colorHex,
}: {
  market: MarketRef;
  row: number;
  good: number;
  color?: string;
}) {
  const open = useOpen();
  return (
    <>
      <Swatch color={color} />
      <NameLink land={{ kind: "market", row }} onOpen={() => open.good(good, row)}>
        {market.market.name}
      </NameLink>
    </>
  );
}

/** A good's picture beside a panel's name */
export function GoodEmblem({ good }: { good: string }) {
  return (
    <span className="block size-8 shrink-0">
      <Eu5Icon family="goods" id={good} alt="" className="origin-top-left scale-50" />
    </span>
  );
}

/**
 * How bad each shortage is, as the filled part of all that was asked for, and
 * then how much it matters
 */
export const shortColumns: Column<Good>[] = [
  {
    key: "share",
    head: "% unmet",
    form: "percent",
    w: 1,
    value: ({ shortUnits, asked }) => share(shortUnits, asked),
    bar: true,
    cut: { whole: () => 1 },
  },
  {
    key: "short",
    head: "Unmet demand",
    form: "amount",
    w: 1,
    value: ({ short }) => short,
    sum: "add",
  },
];
