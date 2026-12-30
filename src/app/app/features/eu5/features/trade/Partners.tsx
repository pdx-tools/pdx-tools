import { useMemo } from "react";
import { DataTable } from "@/components/panel/DataTable";
import { Waiting } from "@/components/panel/Panel";
import { goodText, marketColumn } from "../../panel";
import type { Column } from "@/components/panel/DataTable";
import { useTables } from "../../tables";
import type { TradeModel } from "./figures";
import { goodFlows, partnersOf } from "./flows";
import type { GoodFlow, Partner } from "./flows";
import { marketGoodColumn } from "./parts";

/** The markets that a market sends goods to and gets them from */
export function TradesWith({
  model: { tables, markets },
  market,
}: {
  model: TradeModel;
  market: number;
}) {
  const flows = useTables("flows")?.flows;
  const rows = useMemo(
    () => flows && partnersOf(tables.trade, flows, market),
    [tables, flows, market],
  );
  const columns = useMemo((): Column<Partner>[] => {
    const { trade } = tables;
    return [
      marketColumn(markets, {
        head: "Trade partners",
        unit: "ducats",
        help: "Excludes burgher trades.",
      }),
      goodText(trade, {
        key: "mainExport",
        head: "Main export",
        w: 2,
        market,
        of: ({ mainExport }) => mainExport,
      }),
      {
        key: "exports",
        head: "Exports",
        form: "amount",
        w: 1,
        value: ({ exports }) => exports,
        sum: "add",
        bar: false,
      },
      goodText(trade, {
        key: "mainImport",
        head: "Main import",
        w: 3,
        market,
        of: ({ mainImport }) => mainImport,
      }),
      {
        key: "imports",
        head: "Imports",
        form: "amount",
        w: 1,
        value: ({ imports }) => imports,
        sum: "add",
      },
    ];
  }, [tables, markets, market]);
  if (!rows) return <Waiting title="Trade partners" />;
  return (
    <DataTable
      rows={rows}
      columns={columns}
      sort={{ key: "exports" }}
      noun="markets"
      subject="market"
      other
      empty="No trade with other markets."
    />
  );
}

/** Where a good of a market comes from, and where it goes */
export function GoodRoutes({
  model: { tables, markets },
  good,
  market,
}: {
  model: TradeModel;
  good: number;
  market: number;
}) {
  const flows = useTables("flows")?.flows;
  const routes = useMemo(
    () => flows && goodFlows(tables.trade, flows, market, good),
    [tables, flows, good, market],
  );
  if (!routes) return <Waiting title="Exports to" />;
  return [
    { head: "Imports from", rows: routes.imports },
    { head: "Exports to", rows: routes.exports },
  ].map(({ head, rows }) => {
    if (rows.length === 0) return null;
    const columns: Column<GoodFlow>[] = [
      marketGoodColumn(markets, good, { head }),
      {
        key: "units",
        head: "Units",
        form: "amount",
        w: 1,
        value: ({ units }) => units,
        sum: "add",
      },
      { key: "price", head: "Price there", form: "price", w: 1, value: ({ price }) => price },
    ];
    return (
      <DataTable
        key={head}
        rows={rows}
        columns={columns}
        sort={{ key: "units" }}
        noun="markets"
        other
      />
    );
  });
}
