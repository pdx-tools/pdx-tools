import { useMemo } from "react";
import { formatInt } from "@/lib/format";
import type { MarketRef } from "@/wasm/wasm_eu5";
import {
  countOf,
  figure,
  marketColumn,
  NameLink,
  scopeLine,
  scopeName,
  Swatch,
  useOpen,
} from "../../panel";
import type { Column, Total } from "../../panel";
import { Eu5Icon } from "../../components/icons/Eu5Icon";
import { useScope, useTables } from "../../tables";
import { tradeModel } from "./figures";
import type { Market, TradeModel } from "./figures";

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

/** What the panel covers: "World", or "Players · 22 countries · 88 markets" */
export function scopeWords({ scope, tables, inScope }: TradeModel): string {
  if (scope.kind === "world") return scopeName(scope);
  const { locations } = tables;
  const owners = new Set(scope.countries);
  const only = scope.kind === "countries" && scope.countries.length === 1;
  const isWhole = scope.kind === "markets";
  // A market can reach past the land of the filter, and it counts by its center.
  const count = isWhole
    ? countOf("market", inScope.length)
    : `${formatInt(inScope.length)} market ${inScope.length === 1 ? "center" : "centers"}`;
  if (only) return `${tables.countries.refs[scope.countries[0]].country.name} \u00b7 ${count}`;
  const alive = new Set(locations.owner.filter((owner) => owners.has(owner))).size;
  const line = isWhole
    ? scopeName(scope)
    : scopeLine(scope, {
        countries: alive,
        locations: scope.mask.reduce((sum, inside) => sum + inside, 0),
      });
  return `${line} \u00b7 ${count}`;
}

/** A part of a whole, or null without either */
export const share = (part: number | null, whole: number) =>
  part !== null && whole > 0 ? part / whole : null;

/** Beside a panel's name: what is short, and the `part` of the demand that it is */
export const shortTotal = (ducats: number, part: number | null): Total => ({
  label: `ducats of unmet demand${part === null ? "" : `, ${figure(part, "percent")}`}`,
  value: ducats,
  form: "ducats",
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
