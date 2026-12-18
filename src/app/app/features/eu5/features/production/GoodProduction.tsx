import { useCallback, useMemo } from "react";
import { createColumnHelper } from "@/lib/tanstack-table";
import type { GoodMarketRow, GoodProducerRow, GoodProductionData, GoodRef } from "@/wasm/wasm_eu5";
import { Eu5DataTable, GameSegmented, SectionTitle } from "../../components";
import { Figure } from "../../components/Figure";
import { formatExactPercent, formatFixed, formatPercent } from "../../numberFormatting";
import { InsightReadout, InsightReadoutSkeleton, ReadoutFigure } from "../InsightReadout";
import { Eu5InsightEmptyState, Eu5InsightErrorState } from "../Eu5InsightState";
import { CountryLink, MarketLink } from "../profiles/EntityLink";
import { usePanelNav } from "../profiles/PanelNavContext";
import type { GoodOrigin, GoodScope } from "../profiles/PanelNavContext";
import { useEu5SelectionTrigger } from "../profiles/useEu5Trigger";
import {
  FixedCell,
  PercentCell,
  PriceCell,
  BalanceCell,
  supplyBalance,
  unitDigits,
  units as formatUnits,
  SourceSplit,
  TopRowsTable,
  share,
  ProductionUnrecorded,
} from "./ProductionParts";

/**
 * Who made a good last month: the markets it was made in, and the countries
 * that made it. Opened from a row of goods; the row's country or market, and
 * the selection's, are marked. Opened from a selection's goods, it shows the
 * selection, and the world on request.
 */
export function GoodProduction({ good, origin }: { good: GoodRef; origin?: GoodOrigin }) {
  const { data, error, loading } = useEu5SelectionTrigger(
    (engine) => engine.queries.getGoodProduction(good.key),
    [good.key],
  );

  return (
    <div className="flex flex-col gap-4 px-4 py-4">
      {error ? (
        <Eu5InsightErrorState error={error} />
      ) : loading && !data ? (
        <InsightReadoutSkeleton />
      ) : data && !data.recorded ? (
        <ProductionUnrecorded />
      ) : !data || (data.worldUnits === 0 && data.producers.length === 0) ? (
        <Eu5InsightEmptyState title={`No one made ${good.name} last month.`} body={null} />
      ) : (
        <GoodProductionContent data={data} origin={origin} />
      )}
    </div>
  );
}

function GoodProductionContent({
  data,
  origin,
}: {
  data: GoodProductionData;
  origin?: GoodOrigin;
}) {
  const sources = { rgo: data.rgoUnits, buildings: data.buildingUnits, base: data.baseUnits };

  // The selection, of the kind its rows mark: markets, or countries
  const selection = data.selection;
  const selectionKind = selection?.scope === "markets" ? "markets" : selection && "countries";
  // Opened from a profile, the profile is the selection, so the world is the
  // view; opened from a selection's goods, the selection is.
  const scopable = selectionKind !== undefined && !origin;
  // The scope rides on the page's stack entry, so Back restores it
  const nav = usePanelNav();
  const scope: GoodScope = (nav.top?.kind === "good" && nav.top.scope) || "selection";
  const inSelection = scopable && scope === "selection";
  const selectionPrice = inSelection ? selection?.marketPrice : undefined;
  const scopeToggle = scopable && (
    <GameSegmented
      value={scope}
      onValueChange={(next) => nav.setGoodScope(next as GoodScope)}
      aria-label="Show"
    >
      <GameSegmented.Item value="selection">Your selection</GameSegmented.Item>
      <GameSegmented.Item value="world">World</GameSegmented.Item>
    </GameSegmented>
  );

  return (
    <>
      <InsightReadout
        alwaysShow
        figure={<Figure value={inSelection ? (selection?.units ?? 0) : data.worldUnits} />}
        unit={inSelection ? "units made last month in your selection" : "units made last month"}
        action={scopeToggle || undefined}
      >
        {inSelection && (
          <ReadoutFigure
            value={<Figure value={share(selection?.units ?? 0, data.worldUnits)} form="percent" />}
            label="of world"
          />
        )}
        <ReadoutFigure
          value={`$${formatFixed(selectionPrice ?? data.marketPrice, 2)}`}
          label="average price"
        />
        <ReadoutFigure value={`$${formatFixed(data.basePrice, 2)}`} label="base" />
        <SourceSplit sources={inSelection && selection ? selection : sources} />
      </InsightReadout>

      {(!inSelection || selectionKind === "markets") && (
        <section className="flex flex-col gap-2">
          <SectionTitle>Markets</SectionTitle>
          <MarketsTable data={data} origin={origin} selectedOnly={inSelection} />
        </section>
      )}

      {(!inSelection || selectionKind === "countries") && (
        <section className="flex flex-col gap-2">
          <SectionTitle>Countries</SectionTitle>
          <CountriesTable data={data} origin={origin} selectedOnly={inSelection} />
        </section>
      )}
    </>
  );
}

function isOrigin(origin: GoodOrigin | undefined, kind: GoodOrigin["kind"], id: number) {
  return origin?.kind === kind && origin.id === id;
}

type MarketRow = GoodMarketRow & { share: number; vsBase: number; balance: number };
const marketColumns = createColumnHelper<MarketRow>();

type GoodTableProps = { data: GoodProductionData; origin?: GoodOrigin; selectedOnly: boolean };

function MarketsTable({ data, origin, selectedOnly }: GoodTableProps) {
  const rows = useMemo<MarketRow[]>(
    () =>
      data.markets
        .filter((row) => row.selected || !selectedOnly)
        .map((row) => ({
          ...row,
          share: share(row.units, data.worldUnits),
          vsBase: data.basePrice > 0 ? row.price / data.basePrice - 1 : 0,
          balance: supplyBalance(row.supply, row.demand),
        })),
    [data, selectedOnly],
  );
  const digits = unitDigits(rows.map((row) => row.units));
  const columns = useMemo(
    () => [
      marketColumns.accessor((row) => row.market.market.name, {
        id: "market",
        sortFn: "name",
        meta: Eu5DataTable.meta({ headerLabel: "Market" }),
        cell: ({ row }) => <MarketLink market={row.original.market} aligned tab="production" />,
      }),
      marketColumns.accessor("units", {
        id: "units",
        sortFn: "basic",
        meta: Eu5DataTable.meta({ headerLabel: "Units", variant: "num", width: 80 }),
        cell: ({ row }) => <FixedCell value={row.original.units} digits={digits} />,
      }),
      marketColumns.accessor("price", {
        id: "price",
        sortFn: "basic",
        meta: Eu5DataTable.meta({
          headerLabel: "Price",
          variant: "num",
          width: 80,
        }),
        cell: ({ row }) => (
          <PriceCell
            price={row.original.price}
            vsBase={row.original.vsBase}
            supply={row.original.supply}
            demand={row.original.demand}
          />
        ),
      }),
      marketColumns.accessor("balance", {
        id: "balance",
        sortFn: "basic",
        meta: Eu5DataTable.meta({
          headerLabel: "Balance",
          variant: "num",
          width: 84,
          term: "supplyBalance",
          exact: () => undefined,
        }),
        cell: ({ row }) => <BalanceCell balance={row.original.balance} />,
      }),
      marketColumns.accessor("share", {
        id: "share",
        sortFn: "basic",
        meta: Eu5DataTable.meta({
          headerLabel: "% of world",
          variant: "num",
          secondary: true,
          exact: formatExactPercent,
          width: 100,
        }),
        cell: (info) => <PercentCell ratio={info.getValue()} />,
      }),
    ],
    [digits],
  );
  const pinned = useCallback(
    (row: MarketRow) => isOrigin(origin, "market", row.market.market.key),
    [origin],
  );
  const marked = useCallback((row: MarketRow) => row.selected || pinned(row), [pinned]);

  return (
    <TopRowsTable
      rows={rows}
      columns={columns}
      initialSort="units"
      getRowId={(row) => String(row.market.market.key)}
      // Every row is the selection, so a mark would tell none apart
      isMarked={selectedOnly ? undefined : marked}
      isPinned={pinned}
      getHoverTarget={(row) => ({ kind: "market", marketId: row.market.market.key })}
      noun="markets"
      labelColumn="market"
      other={(rest) => ({
        units: formatUnits(rest.reduce((acc, row) => acc + row.units, 0)),
        share: formatPercent(rest.reduce((acc, row) => acc + row.share, 0)),
      })}
    />
  );
}

type CountryRow = GoodProducerRow & {
  share: number;
  /** Units per 1,000 RGO workers, when the country has the good as its raw material */
  rgoYield: number | undefined;
};
const countryColumns = createColumnHelper<CountryRow>();

function CountriesTable({ data, origin, selectedOnly }: GoodTableProps) {
  const rows = useMemo<CountryRow[]>(
    () =>
      data.producers
        .filter((row) => row.selected || !selectedOnly)
        .map((row) => ({
          ...row,
          share: share(row.units, data.worldUnits),
          rgoYield: row.rgoWorkers > 0 ? row.rgo / row.rgoWorkers : undefined,
        })),
    [data, selectedOnly],
  );
  const showYield = data.rgoUnits > 0;

  const digits = unitDigits(rows.map((row) => row.units));
  const columns = useMemo(
    () => [
      countryColumns.accessor((row) => row.country.country.name, {
        id: "country",
        sortFn: "name",
        meta: Eu5DataTable.meta({ headerLabel: "Country" }),
        cell: ({ row }) => <CountryLink country={row.original.country} aligned tab="production" />,
      }),
      countryColumns.accessor("units", {
        id: "units",
        sortFn: "basic",
        meta: Eu5DataTable.meta({ headerLabel: "Units", variant: "num", width: 80 }),
        cell: ({ row }) => <FixedCell value={row.original.units} digits={digits} />,
      }),
      countryColumns.accessor("share", {
        id: "share",
        sortFn: "basic",
        meta: Eu5DataTable.meta({
          headerLabel: "% of world",
          variant: "num",
          // The yield takes its place in the docked inset
          secondary: showYield,
          exact: formatExactPercent,
          width: 100,
        }),
        cell: (info) => <PercentCell ratio={info.getValue()} />,
      }),
      ...(showYield
        ? [
            countryColumns.accessor("rgoYield", {
              id: "rgoYield",
              sortFn: "basic",
              sortUndefined: "last",
              meta: Eu5DataTable.meta({
                headerLabel: "RGO / 1K workers",
                variant: "num",
                width: 128,
                term: "rgoOutputPerWorkers",
              }),
              cell: (info) => {
                const value = info.getValue();
                return value === undefined ? (
                  <span className="text-game-ink-500">—</span>
                ) : (
                  <FixedCell value={value} />
                );
              },
            }),
          ]
        : []),
    ],
    [showYield, digits],
  );
  const pinned = useCallback(
    (row: CountryRow) => isOrigin(origin, "country", row.country.country.key),
    [origin],
  );
  const marked = useCallback((row: CountryRow) => row.selected || pinned(row), [pinned]);

  return (
    <TopRowsTable
      rows={rows}
      columns={columns}
      initialSort="units"
      getRowId={(row) => String(row.country.country.key)}
      // Every row is the selection, so a mark would tell none apart
      isMarked={selectedOnly ? undefined : marked}
      isPinned={pinned}
      getHoverTarget={(row) => ({ kind: "country", countryIdx: row.country.country.key })}
      noun="countries"
      labelColumn="country"
      other={(rest) => ({
        units: formatUnits(rest.reduce((acc, row) => acc + row.units, 0)),
        share: formatPercent(rest.reduce((acc, row) => acc + row.share, 0)),
      })}
    />
  );
}
