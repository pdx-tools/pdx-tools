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
  useNarrowed,
  useOpen,
  useOwnCountry,
  useSet,
} from "../../panel";
import type { Column, Total } from "../../panel";
import { byCountry, NONE } from "../../tables";
import { goodsOf, knowsMakers, mainSource, makersOf, tradersOf } from "./figures";
import type { Maker, Trader, TradeModel } from "./figures";
import { MarketGoodPanel } from "./MarketGoodPanel";
import { priceTone, usePriceMap } from "./priceMap";
import { PriceProfile } from "./PriceProfile";
import {
  GoodEmblem,
  largestMarket,
  marketGoodColumn,
  reachOf,
  share,
  SHORT,
  shortTotal,
  useTrade,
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

function World({ model, good }: { model: TradeModel; good: number }) {
  useSet("market", good);
  const narrowed = useNarrowed("market");
  const open = useOpen();
  const ownCountry = useOwnCountry(model.tables.countries, model.scope);
  const { tables, scope, markets, inScope, isPart, addsUp, world, average } = model;
  const { trade, countries, countryGoods } = tables;
  const own = largestMarket(inScope, ownCountry);
  const { key, name } = trade.goods[good];
  const price = world[good].paid;

  const { traders, chosen, over, making } = useMemo(() => {
    const inside = new Set(inScope.map(({ row }) => row));
    const traders = tradersOf(trade, good);
    return {
      traders,
      chosen: traders.filter(({ row }) => inside.has(row)),
      over: goodsOf(trade, inScope)[good],
      making: trade.good.filter((row, i) => row === good && trade.made[i] > 0).length,
    };
  }, [trade, inScope, good]);
  usePriceMap(model, good, traders, chosen);
  const makers = useMemo(() => makersOf(model, good), [model, good]);

  const isWorld = scope.kind === "world";
  const ofCountries = byCountry(scope) && countryGoods.recorded;
  const units = ofCountries ? makers.reduce((sum, { made }) => sum + made, 0) : over.made;
  const output = ofCountries ? units * (average[good] ?? 0) : over.output;
  const isMade = units > 0;
  const hasOutput = ofCountries || addsUp;
  // Of traces alone, the column would be zeros.
  const isShort = chosen.some(({ short, asked }) => short > 0 && short >= 0.005 * asked);

  const nameOf = useCallback((row: number) => markets[row].ref.market.name, [markets]);
  const { lacking, spare } = useMemo(() => {
    const units = (
      key: "deficit" | "surplus" | "made" | "short",
      head: string,
    ): Column<Trader> => ({
      key,
      head,
      form: "amount",
      w: 1,
      value: (trader) => trader[key],
      sum: "add",
    });
    const priced: Column<Trader> = {
      key: "price",
      head: "Price",
      form: "price",
      w: 1,
      value: ({ price }) => price,
    };
    const names = (head: string, help?: string) =>
      marketGoodColumn<Trader>(
        markets,
        good,
        { head, help },
        price === null ? undefined : (trader) => priceTone(trader.price / price),
      );
    return {
      lacking: [
        names(
          "Deficit",
          `Local output against demand, before trade.${isShort ? ` Unmet demand ${SHORT.toLowerCase()}` : ""}`,
        ),
        units("deficit", "Units"),
        ...(isShort ? [units("short", "Unmet demand")] : []),
        priced,
      ],
      spare: [
        names("Surplus"),
        units("surplus", "Units"),
        units("made", "Output"),
        ...(isShort ? [{ ...units("short", "Unmet demand"), w: 2 as const }] : []),
        priced,
      ],
    };
  }, [markets, good, price, isShort]);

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
  const line = isWorld
    ? [
        `Made in ${making === inScope.length ? "all" : `${formatInt(making)} of`} ${formatInt(inScope.length)} markets`,
        main && `${main.part > 0.9995 ? "" : `${figure(main.part, "percent")} `}from ${main.name}`,
      ]
        .filter(Boolean)
        .join(" \u00b7 ")
    : null;
  // The markets count as a whole, with what others make in them.
  const place = ofCountries ? " on own land" : isPart && addsUp ? " in the market" : "";
  const ducatsMade = `ducats of output${place} last month`;
  const ofBase = share(price, trade.basePrice[good]);

  const marketTable = (columns: Column<Trader>[], key: "deficit" | "surplus") => {
    const rows = chosen.filter((trader) => trader[key] > 0);
    // A drag over one side leaves none of the other.
    if (narrowed && !rows.some(({ row }) => narrowed.rows.has(row))) return null;
    return (
      <DataTable
        rows={rows}
        columns={columns}
        sort={{ key }}
        subject="market"
        first={5}
        other={!isPart}
        own={own}
      />
    );
  };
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
              ...(hasOutput
                ? [
                    {
                      label: `${ducatsMade}, ${figure(units, "amount")} units${
                        isWorld
                          ? ""
                          : `, ${figure(units / (world[good].made || 1), "percent")} of world`
                      }`,
                      value: output,
                      form: "ducats",
                    } satisfies Total,
                  ]
                : []),
              {
                label: `average price${isWorld ? "" : " in the world"}${ofBase === null ? "" : `, ${figure(ofBase, "percent")} of base price`}`,
                value: price,
                form: "price",
              },
              ...reachOf(model),
            ]
          : [
              { label: ducatsMade, value: 0, form: "ducats" },
              ...(addsUp ? [shortTotal(over.short, share(over.shortUnits, over.asked))] : []),
              ...reachOf(model),
            ]
      }
    >
      <Columns>
        {price !== null && (
          <PriceProfile
            traders={traders}
            chosen={chosen}
            name={nameOf}
            average={price}
            own={own}
            isShort={isShort}
            open={(row) => open.good(good, row)}
          />
        )}
        <div className="grid gap-y-[22px]">
          {marketTable(lacking, "deficit")}
          {marketTable(spare, "surplus")}
        </div>
      </Columns>
      <Columns>
        {countryTable}
        {land}
      </Columns>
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
