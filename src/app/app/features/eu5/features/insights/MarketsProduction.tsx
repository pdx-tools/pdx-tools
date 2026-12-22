import { useMemo } from "react";
import { createColumnHelper } from "@/lib/tanstack-table";
import { formatInt } from "@/lib/format";
import type {
  ProductionCountryRow,
  ProductionInsightData,
  ProductionMarketRow,
} from "@/wasm/wasm_eu5";
import { Eu5DataTable, SectionTitle } from "../../components";
import { Figure } from "../../components/Figure";
import { formatExactPercent, formatPercent } from "../../numberFormatting";
import { InsightReadout, InsightReadoutSkeleton, ReadoutFigure } from "../InsightReadout";
import { Eu5InsightEmptyState, Eu5InsightErrorState } from "../Eu5InsightState";
import { CountryLink, MarketLink } from "../profiles/EntityLink";
import { usePanelNav } from "../profiles/PanelNavContext";
import type { ProductionBasis } from "../profiles/PanelNavContext";
import { useEu5SelectionTrigger } from "../profiles/useEu5Trigger";
import {
  BasisToggle,
  MoneyCell,
  PercentCell,
  ProductionGoodsTable,
  TopGoods,
  TopRowsTable,
  money,
  share,
  ProductionUnrecorded,
} from "../production/ProductionParts";

const BACK_LABEL = "Markets · Production";

/**
 * The Production view of the Markets insight: what the scope made last
 * month. Without a selection, the world; with a selection of countries, the
 * countries' own production; with any other selection, the markets whose
 * center is in it, as in the Goods view.
 */
export function MarketsProduction() {
  const { productionBasis: basis } = usePanelNav();
  const query = useEu5SelectionTrigger((engine) => engine.queries.getProductionInsight());
  const data = query.data;

  if (query.error) return <Eu5InsightErrorState error={query.error} />;
  if (!data) return <InsightReadoutSkeleton />;
  if (!data.goods.recorded) {
    return <ProductionUnrecorded />;
  }
  if (data.goods.goods.length === 0) {
    return (
      <Eu5InsightEmptyState
        title={
          data.scope === "markets"
            ? "No market is centered in the selection."
            : "The selection made nothing last month."
        }
        body={null}
      />
    );
  }

  const whole = basis === "base" ? data.goods.baseValue : data.goods.marketValue;
  const world = data.scope === "world";
  return (
    <div
      aria-busy={query.loading || undefined}
      className={query.loading ? "flex flex-col gap-4 opacity-60" : "flex flex-col gap-4"}
    >
      <ProductionReadout data={data} basis={basis} />

      <section className="flex flex-col gap-2">
        <SectionTitle>Goods</SectionTitle>
        <ProductionGoodsTable
          goods={data.goods.goods}
          basis={basis}
          backLabel={BACK_LABEL}
          worldShare={!world}
          localPrice={data.scope === "markets"}
          estimate={data.scope === "countries"}
        />
      </section>

      {data.countries.length > 0 && (
        <section className="flex flex-col gap-2">
          <SectionTitle>Countries</SectionTitle>
          <CountriesTable
            rows={data.countries}
            basis={basis}
            whole={whole}
            shareLabel={world ? "% of world" : "% of selection"}
          />
        </section>
      )}

      {data.markets.length > 0 && (
        <section className="flex flex-col gap-2">
          <SectionTitle>Markets</SectionTitle>
          <MarketsTable
            rows={data.markets}
            basis={basis}
            whole={whole}
            shareLabel={world ? "% of world" : "% of selection"}
          />
        </section>
      )}
    </div>
  );
}

function ProductionReadout({
  data,
  basis,
}: {
  data: ProductionInsightData;
  basis: ProductionBasis;
}) {
  const goods = data.goods;
  const value = basis === "base" ? goods.baseValue : goods.marketValue;
  const world = basis === "base" ? goods.worldBaseValue : goods.worldMarketValue;
  return (
    <InsightReadout
      figure={
        <Figure
          value={value}
          prefix={data.scope === "countries" && basis === "market" ? "\u2248$" : "$"}
        />
      }
      unit="output value last month"
      action={<BasisToggle />}
    >
      {data.scope !== "world" && (
        <ReadoutFigure
          value={<Figure value={share(value, world)} form="percent" />}
          label="of world"
        />
      )}
    </InsightReadout>
  );
}

type EntityValue = { value: number; share: number; goodCount: number };

/** The columns that the country and market rankings share, after the name */
function valueColumns<T extends EntityValue & { topGoods: ProductionCountryRow["topGoods"] }>(
  helper: ReturnType<typeof createColumnHelper<T>>,
  shareLabel: string,
  /** Values are estimates: a country's, at market prices */
  approx = false,
) {
  return [
    helper.accessor((row) => row.value, {
      id: "value",
      sortFn: "basic",
      meta: Eu5DataTable.meta({ headerLabel: "Output value", variant: "num", width: 112 }),
      cell: (info) => <MoneyCell value={info.getValue()} approx={approx} />,
    }),
    helper.accessor((row) => row.share, {
      id: "share",
      sortFn: "basic",
      meta: Eu5DataTable.meta({
        headerLabel: shareLabel,
        variant: "num",
        width: 124,
        exact: formatExactPercent,
      }),
      cell: (info) => <PercentCell ratio={info.getValue()} />,
    }),
    helper.accessor((row) => row.goodCount, {
      id: "goodCount",
      sortFn: "basic",
      meta: Eu5DataTable.meta({
        headerLabel: "Goods",
        variant: "num",
        width: 64,
        exact: () => undefined,
      }),
      cell: (info) => (
        <Eu5DataTable.NumericCell>{formatInt(info.getValue())}</Eu5DataTable.NumericCell>
      ),
    }),
    helper.display({
      id: "topGoods",
      enableSorting: false,
      meta: Eu5DataTable.meta({ headerLabel: "Top goods", width: 84 }),
      cell: ({ row }) => <TopGoods goods={row.original.topGoods} />,
    }),
  ];
}

function otherValue<T extends EntityValue>(rest: T[], approx = false) {
  return {
    value: `${approx ? "\u2248" : ""}${money(rest.reduce((acc, row) => acc + row.value, 0))}`,
    share: formatPercent(rest.reduce((acc, row) => acc + row.share, 0)),
  };
}

type MarketValueRow = ProductionMarketRow & EntityValue;
const marketColumns = createColumnHelper<MarketValueRow>();

function MarketsTable({
  rows: data,
  basis,
  whole,
  shareLabel,
}: {
  rows: ProductionMarketRow[];
  basis: ProductionBasis;
  whole: number;
  shareLabel: string;
}) {
  const rows = useMemo<MarketValueRow[]>(
    () =>
      data.map((row) => {
        const value = basis === "base" ? row.baseValue : row.marketValue;
        return { ...row, value, share: share(value, whole) };
      }),
    [data, basis, whole],
  );
  const columns = useMemo(
    () => [
      marketColumns.accessor((row) => row.market.market.name, {
        id: "market",
        sortFn: "name",
        meta: Eu5DataTable.meta({ headerLabel: "Market" }),
        cell: ({ row }) => (
          <MarketLink
            market={row.original.market}
            aligned
            backLabel={BACK_LABEL}
            tab="production"
          />
        ),
      }),
      ...valueColumns(marketColumns, shareLabel),
    ],
    [shareLabel],
  );

  return (
    <TopRowsTable
      rows={rows}
      columns={columns}
      initialSort="value"
      getRowId={(row) => String(row.market.market.key)}
      getHoverTarget={(row) => ({ kind: "market", marketId: row.market.market.key })}
      noun="markets"
      labelColumn="market"
      other={otherValue}
    />
  );
}

type CountryValueRow = ProductionCountryRow & EntityValue;
const countryColumns = createColumnHelper<CountryValueRow>();

function CountriesTable({
  rows: data,
  basis,
  whole,
  shareLabel,
}: {
  rows: ProductionCountryRow[];
  basis: ProductionBasis;
  whole: number;
  shareLabel: string;
}) {
  const rows = useMemo<CountryValueRow[]>(
    () =>
      data.map((row) => {
        const value = basis === "base" ? row.baseValue : row.marketValue;
        return { ...row, value, share: share(value, whole) };
      }),
    [data, basis, whole],
  );
  const columns = useMemo(
    () => [
      countryColumns.accessor((row) => row.country.country.name, {
        id: "country",
        sortFn: "name",
        meta: Eu5DataTable.meta({ headerLabel: "Country" }),
        cell: ({ row }) => (
          <CountryLink
            country={row.original.country}
            aligned
            backLabel={BACK_LABEL}
            tab="production"
          />
        ),
      }),
      ...valueColumns(countryColumns, shareLabel, basis === "market"),
    ],
    [shareLabel, basis],
  );

  return (
    <TopRowsTable
      rows={rows}
      columns={columns}
      initialSort="value"
      getRowId={(row) => String(row.country.country.key)}
      getHoverTarget={(row) => ({ kind: "country", countryIdx: row.country.country.key })}
      noun="countries"
      labelColumn="country"
      other={(rest) => otherValue(rest, basis === "market")}
    />
  );
}
