import { useCallback, useMemo } from "react";
import { formatInt } from "@/lib/format";
import {
  Columns,
  countryColumn,
  DataTable,
  figure,
  firstRows,
  locationColumn,
  ofSubjects,
  ownerColumn,
  Panel,
  PanelWaiting,
  Scatter,
  useNarrowed,
  useOpen,
  useOwnCountry,
  useSet,
} from "../../panel";
import type { Axis, Column } from "../../panel";
import { NONE } from "../../tables";
import { byCountry, goodsOf, inTurn, knowsMakers, leaders, mainSource, makersOf } from "./figures";
import type { Maker, TradeModel } from "./figures";
import { MarketGoodPanel } from "./MarketGoodPanel";
import {
  GoodEmblem,
  largestMarket,
  marketGoodColumn,
  scopeWords,
  share,
  SHORT,
  shortTotal,
  useTrade,
  WHOLE_MARKETS,
} from "./parts";

/** A good in one market, or in all markets of the scope */
export function GoodPanel({ good, market }: { good: number; market?: number }) {
  const model = useTrade();
  if (!model) return <PanelWaiting name="Good" title="Markets" />;
  return market === undefined ? (
    <World model={model} good={good} />
  ) : (
    <MarketGoodPanel model={model} good={good} market={market} />
  );
}

/** A market that has a good or asks for it, in units */
interface Seller {
  row: number;
  made: number;
  supply: number;
  demand: number;
  /** `demand` without traders and construction */
  asked: number;
  short: number;
  price: number | null;
}

const demanded: Axis<Seller> = {
  label: "Demand",
  unit: "units",
  form: "amount",
  log: true,
  min: 0.5,
  value: ({ demand }) => demand,
};
const priced: Axis<Seller> = {
  label: "Price",
  unit: "ducats",
  form: "price",
  value: ({ price }) => price,
};
const unsupplied = [
  { label: "No supply", has: ({ supply }: Seller) => supply <= 0, mark: "ring" as const },
];

function World({ model, good }: { model: TradeModel; good: number }) {
  useSet("market", good);
  const open = useOpen();
  const ownCountry = useOwnCountry(model.tables.countries, model.scope);
  const { tables, scope, markets, inScope, world, average, paid } = model;
  const { trade, countries, countryGoods } = tables;
  const own = largestMarket(inScope, ownCountry);
  const { key, name } = trade.goods[good];
  const price = paid[good];

  const { sellers, over } = useMemo(() => {
    const inside = new Set(inScope.map(({ row }) => row));
    const sellers: Seller[] = [];
    trade.good.forEach((row, i) => {
      if (row !== good || !inside.has(trade.market[i])) return;
      // The save also lists a good that a market never had.
      if (!trade.supply[i] && !trade.demand[i] && !trade.stockpile[i]) return;
      sellers.push({
        row: trade.market[i],
        made: trade.made[i],
        supply: trade.supply[i],
        demand: trade.demand[i],
        asked: trade.asked[i],
        short: trade.short[i],
        price: trade.price[i] || null,
      });
    });
    return { sellers, over: goodsOf(trade, inScope)[good] };
  }, [trade, inScope, good]);
  const makers = useMemo(() => makersOf(model, good), [model, good]);

  const isWorld = scope.kind === "world";
  const ofCountries = byCountry(scope) && countryGoods.recorded;
  const units = ofCountries ? makers.reduce((sum, { made }) => sum + made, 0) : over.made;
  const output = ofCountries ? units * (average[good] ?? 0) : over.output;
  const isMade = units > 0;
  // Of a trace, the column would be zeros.
  const isShort = over.shortUnits >= 0.005 * over.asked && over.shortUnits > 0;

  const nameOf = useCallback(({ row }: Seller) => markets[row].ref.market.name, [markets]);
  const label = useMemo(() => {
    const wanted = ({ demand, price }: Seller) => (demand >= 5 ? price : null);
    return inTurn(
      leaders(sellers, 4, ({ demand }) => demand),
      leaders(sellers, 4, wanted),
      leaders(sellers, 2, (seller) => {
        const price = wanted(seller);
        return price === null ? null : -price;
      }),
    );
  }, [sellers]);

  const marketColumns = useMemo(() => {
    const names = marketGoodColumn<Seller>(markets, good, {
      head: "Markets",
      unit: "units",
      help: [!isWorld && WHOLE_MARKETS, isShort && SHORT].filter(Boolean).join(" ") || undefined,
    });
    const demand: Column<Seller> = {
      key: "demand",
      head: "Demand",
      form: "amount",
      w: isMade ? 1 : 2,
      value: ({ demand }) => demand,
      sum: "add",
    };
    const made: Column<Seller> = {
      key: "made",
      head: "Made",
      form: "amount",
      // On a phone the countries below say who makes it.
      w: !isMade ? 3 : isShort ? 2 : 1,
      value: ({ made }) => made,
      sum: "add",
    };
    const lacks: Column<Seller> = {
      key: "short",
      head: "Short",
      form: "amount",
      w: 1,
      value: ({ short }) => short,
      sum: "add",
    };
    const price: Column<Seller> = {
      key: "price",
      head: "Price",
      form: "price",
      w: 1,
      value: ({ price }) => price,
    };
    // What nobody here makes is judged by who lacks it.
    if (!isMade && isShort) return [names, lacks, demand, made, price];
    return [names, demand, made, ...(isShort ? [lacks] : []), price];
  }, [markets, good, isWorld, isMade, isShort]);

  const countryColumns = useMemo(
    (): Column<Maker>[] => [
      countryColumn(countries, { head: "Countries", unit: "units" }),
      {
        key: "made",
        head: "Made",
        form: "amount",
        w: 1,
        value: ({ made }) => made,
        sum: "add",
      },
      {
        key: "share",
        head: "% of world",
        form: "percent",
        w: 1,
        value: ({ made }) => share(made, world[good].made),
        sum: "add",
      },
    ],
    [countries, world, good],
  );

  const main = isWorld ? mainSource(trade, good) : null;
  const making = sellers.filter(({ made }) => made > 0).length;
  const line = isWorld
    ? [
        `Made in ${making === inScope.length ? "all" : `${formatInt(making)} of`} ${formatInt(inScope.length)} markets`,
        main && `${main.part > 0.9995 ? "" : `${figure(main.part, "percent")} `}from ${main.name}`,
      ]
        .filter(Boolean)
        .join(" \u00b7 ")
    : scopeWords(model);
  const ofBase = share(price, trade.basePrice[good]);

  const plane = (
    <Scatter
      rows={sellers}
      subject="market"
      name={nameOf}
      x={demanded}
      y={priced}
      keys={unsupplied}
      reference={price === null ? undefined : { value: price, label: "Average paid" }}
      label={label}
      own={own}
      open={(row) => open.good(good, row)}
    />
  );
  const marketTable = (
    <DataTable
      rows={sellers}
      columns={marketColumns}
      sort={{ key: isMade || !isShort ? "demand" : "short" }}
      subject="market"
      other
      own={own}
      empty="No market has its center here."
    />
  );
  // What a country makes is of all its land, so it says nothing of markets or of
  // single locations. An older save has no goods by country.
  const hasCountries = knowsMakers(model) && isMade;
  const countryTable = hasCountries && (
    <DataTable
      rows={makers}
      columns={countryColumns}
      sort={{ key: "made" }}
      other={!byCountry(scope)}
      first={firstRows(scope, makers.length)}
      own={ownCountry}
    />
  );
  const land = <Locations model={model} good={good} />;

  return (
    <Panel
      name={name}
      emblem={<GoodEmblem good={key} />}
      scope={line}
      totals={
        isMade
          ? [
              {
                label: `ducats made last month, ${figure(units, "amount")} units${
                  isWorld ? "" : `, ${figure(units / (world[good].made || 1), "percent")} of world`
                }`,
                value: output,
                form: "ducats",
              },
              {
                label: `average paid${isWorld ? "" : " in the world"}${ofBase === null ? "" : `, ${figure(ofBase, "percent")} of base price`}`,
                value: price,
                form: "price",
              },
            ]
          : [
              { label: "ducats made last month", value: 0, form: "ducats" },
              shortTotal(over.short, share(over.shortUnits, over.asked)),
            ]
      }
    >
      {isWorld ? (
        <>
          <Columns>
            {plane}
            {marketTable}
          </Columns>
          <Columns>
            {countryTable}
            {land}
          </Columns>
        </>
      ) : (
        <>
          {countryTable}
          <Columns>
            {plane}
            {marketTable}
          </Columns>
          {land}
        </>
      )}
    </Panel>
  );
}

/** Where a raw material is dug, in the scope and in the markets that a drag left */
function Locations({ model: { tables, scope }, good }: { model: TradeModel; good: number }) {
  const narrowed = useNarrowed("market");
  const { locations, countries } = tables;
  const { rows, columns } = useMemo(() => {
    const rows: { row: number }[] = [];
    locations.rawMaterial.forEach((material, row) => {
      if (
        material === good &&
        scope.mask[row] === 1 &&
        locations.owner[row] !== NONE &&
        (!narrowed || narrowed.rows.has(locations.market[row]))
      )
        rows.push({ row });
    });
    const columns: Column<{ row: number }>[] = [
      locationColumn(locations, {
        head: "Locations",
        of: ofSubjects("market", narrowed?.rows.size),
      }),
      ownerColumn(countries, locations, 1),
      {
        key: "level",
        head: "RGO level",
        form: "count",
        w: 1,
        value: ({ row }) => locations.rgoLevel[row],
        bar: false,
      },
      {
        key: "people",
        head: "Population",
        form: "people",
        w: 2,
        value: ({ row }) => locations.people[row],
      },
    ];
    return { rows, columns };
  }, [locations, countries, scope, good, narrowed]);
  const isDug = useMemo(() => locations.rawMaterial.includes(good), [locations, good]);

  return (
    isDug && (
      <DataTable
        rows={rows}
        columns={columns}
        sort={{ key: "level" }}
        first={5}
        empty="No locations with this raw material."
      />
    )
  );
}
