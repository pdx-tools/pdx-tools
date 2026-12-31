import { useCallback, useMemo } from "react";
import { DataTable } from "@/components/panel/DataTable";
import { Columns, Panel, Waiting } from "@/components/panel/Panel";
import { Scatter } from "@/components/panel/Scatter";
import { ShadedGrid } from "@/components/panel/ShadedGrid";
import { Swatch } from "@/components/panel/names";
import { axisFloor } from "@/components/panel/scale";
import { useSet } from "@/components/panel/set";
import {
  countryColumn,
  countryText,
  firstRows,
  goodColumn,
  goodText,
  marketColumn,
  marketText,
  PanelWaiting,
  useOpen,
  useOwnCountry,
} from "../../panel";
import type { Column } from "@/components/panel/DataTable";
import type { Head } from "@/components/panel/ShadedGrid";
import type { Axis } from "@/components/panel/scale";
import { Eu5Icon } from "../../components/icons/Eu5Icon";
import { byCountry, showsWorld, useTables, worldScope } from "../../tables";
import type { Tables } from "../../tables";
import {
  countriesOf,
  goodRows,
  goodsOf,
  inTurn,
  knowsMakers,
  leaders,
  shortGoods,
  worstShortages,
} from "./figures";
import type {
  CountryTrade,
  Good,
  GoodRow,
  Market,
  ScopeMarket,
  Shortage,
  TradeModel,
} from "./figures";
import { largestMarket, share, SHORT, shortColumns, shortTotal, reachOf, useTrade } from "./parts";
import { PriceChart } from "./PriceChart";
import { priceGrid } from "./priceGrid";

/** What goods cost in the markets of the scope, what these lack, and who trades there */
export function MarketsPanel() {
  const model = useTrade();
  if (!model) return <PanelWaiting name="Markets" title="Markets" />;
  const { inScope, isPart, scope } = model;
  const total = (value: (market: ScopeMarket) => number) =>
    inScope.reduce((sum, market) => sum + value(market), 0);
  const short = total((market) => market.short);
  return (
    <Panel
      name="Markets"
      totals={
        isPart
          ? [
              { label: "people", value: total(({ peopleHere }) => peopleHere), form: "people" },
              ...reachOf(model),
            ]
          : [
              {
                label: "ducats of goods bought last month",
                value: total((market) => market.bought),
                form: "amount",
              },
              shortTotal(
                short,
                share(
                  short,
                  total((market) => market.asked),
                ),
              ),
            ]
      }
      tabs={[
        { id: "markets", label: "Markets", body: <Markets model={model} /> },
        { id: "goods", label: "Goods", body: <Goods model={model} /> },
        // What a trader has in a market is of all the market.
        ...(!isPart || byCountry(scope)
          ? [{ id: "countries", label: "Countries", body: <Countries model={model} /> }]
          : []),
      ]}
    />
  );
}

function Goods({ model }: { model: TradeModel }) {
  useSet("market", "goods");
  const { tables, scope, markets, inScope, isPart, addsUp, world } = model;
  const { shortages, goods, lackColumns, columns } = useMemo(() => {
    const { trade, countries } = tables;
    const over = goodsOf(trade, inScope);
    const isWorld = scope.kind === "world";
    const lackColumns: Column<Good>[] = [
      goodColumn(trade, { head: "Shortages", unit: "ducats", help: SHORT }),
      ...(inScope.length > 1
        ? [
            marketText<Good>(markets, {
              key: "most",
              head: "Most in",
              w: 3,
              of: (good) => good.mostShort,
            }),
          ]
        : []),
      ...shortColumns,
    ];
    const columns: Column<GoodRow>[] = [
      goodColumn(trade, {
        head: "Goods",
        unit: "ducats",
      }),
      ...(knowsMakers(model) && (isWorld || scope.countries.length > 1)
        ? [
            countryText<GoodRow>(countries, {
              key: "maker",
              head: "Top producer",
              // The columns of a filter have its room.
              w: isWorld ? 2 : 3,
              of: (good) => good.maker,
            }),
          ]
        : []),
      {
        key: "output",
        // The prices beside it are of whole markets.
        head: !isPart ? "Output" : knowsMakers(model) ? "Output on own land" : "Market output",
        form: "amount",
        w: 1,
        value: (good) => good.output,
        sum: "add",
        bar: false,
      },
      ...(byCountry(scope)
        ? []
        : [
            {
              key: "surplus",
              head: "Unsold",
              form: "amount",
              w: 2,
              value: (good) => good.surplus,
              sum: "add",
            } satisfies Column<GoodRow>,
          ]),
      ...(addsUp
        ? [
            {
              key: "base",
              head: "% of base price",
              form: "percent",
              w: 1,
              value: (good) => share(good.paid, trade.basePrice[good.row]),
            } satisfies Column<GoodRow>,
          ]
        : []),
      ...(isWorld
        ? []
        : [
            {
              key: "world",
              head: "% of world",
              form: "percent",
              w: 1,
              value: (good) => share(good.units, world[good.row].made),
            } satisfies Column<GoodRow>,
          ]),
    ];
    return {
      shortages: shortGoods(trade, inScope),
      goods: goodRows(model, over),
      lackColumns,
      columns,
    };
  }, [model, tables, scope, markets, inScope, isPart, addsUp, world]);

  return (
    <Columns>
      <PriceChart trade={tables.trade} markets={inScope} />
      {addsUp ? (
        <DataTable
          rows={shortages}
          columns={lackColumns}
          sort={{ key: "short" }}
          noun="goods"
          subject="good"
          first={5}
          other
          empty="No shortages."
        />
      ) : (
        <Shortages model={model} />
      )}
      {(addsUp || knowsMakers(model)) && (
        <DataTable rows={goods} columns={columns} sort={{ key: "output" }} subject="good" other />
      )}
    </Columns>
  );
}

/** What several markets lack, each good where most of it is missing */
function Shortages({ model: { tables, markets, inScope } }: { model: TradeModel }) {
  const { trade } = tables;
  const rows = useMemo(() => worstShortages(trade, inScope), [trade, inScope]);
  const columns = useMemo((): Column<Shortage>[] => {
    const [part, ducats] = shortColumns;
    return [
      goodColumn(trade, { head: "Shortages", unit: "ducats", help: SHORT }),
      { key: "markets", head: "Markets", form: "count", w: 2, value: ({ markets }) => markets },
      marketText(markets, { key: "most", head: "Most in", w: 1, of: ({ mostShort }) => mostShort }),
      { ...part, head: "% unmet there", w: 3, bar: undefined },
      { ...ducats, head: "Unmet there" },
    ];
  }, [trade, markets]);
  return (
    <DataTable
      rows={rows}
      columns={columns}
      sort={{ key: "short" }}
      noun="goods"
      subject="good"
      first={5}
      empty="No shortages."
    />
  );
}

const WITHOUT_LAND = -1;

/** The countries of the scope, and one row for the companies, clans and orders of the world */
function countryRows(model: TradeModel, flows: Tables["flows"]): CountryTrade[] {
  const { scope } = model;
  const all = countriesOf(model, flows);
  if (byCountry(scope)) {
    const countries = new Set(scope.countries);
    return all.filter(({ row, locations }) => countries.has(row) && locations > 0);
  }
  if (scope.kind !== "world")
    return all.filter(
      ({ locations, capacity, advantage, carried }) =>
        locations + capacity + advantage + carried > 0,
    );
  const rest = all.filter(({ locations }) => locations === 0);
  const sum = (value: (country: CountryTrade) => number) =>
    rest.reduce((total, country) => total + value(country), 0);
  const landless: CountryTrade = {
    row: WITHOUT_LAND,
    output: sum(({ output }) => output),
    main: null,
    advantage: sum(({ advantage }) => advantage),
    capacity: sum(({ capacity }) => capacity),
    profit: sum(({ profit }) => profit),
    carried: sum(({ carried }) => carried),
    locations: 0,
  };
  const has = landless.output + landless.advantage + landless.capacity + landless.carried > 0;
  return [...all.filter(({ locations }) => locations > 0), ...(has ? [landless] : [])];
}

const isLand = ({ row }: CountryTrade) => row !== WITHOUT_LAND;
const perCapacity = ({ profit, capacity }: CountryTrade) => share(profit, capacity);
/** The rate of a country with less says little. */
const LITTLE_CAPACITY = 10;

function Countries({ model }: { model: TradeModel }) {
  useSet("country", "countries");
  const flows = useTables("flows")?.flows;
  return flows ? <Traders model={model} flows={flows} /> : <Waiting title="Countries" />;
}

/** Who earns from trade: by much capacity, or by good use of it */
function Traders({ model, flows }: { model: TradeModel; flows: Tables["flows"] }) {
  const open = useOpen();
  const own = useOwnCountry(model.tables.countries, model.scope);
  const { tables, scope } = model;
  const nameOf = useCallback(
    ({ row }: CountryTrade) => tables.countries.refs[row].country.name,
    [tables],
  );
  const { rows, columns, isWhole, landed, world, x, y, label, average } = useMemo(() => {
    const { countries, trade } = tables;
    // The save has the profit of a country's trade as a whole, and not by market.
    const isLocal = scope.kind !== "world" && !byCountry(scope);
    const isWhole = !isLocal && countries.tradeRecorded;
    const names = countryColumn<CountryTrade>(countries, {
      head: "Countries",
      unit: "ducats",
      help: isWhole ? "Trade profit: what trade brought the treasury last month." : undefined,
    });
    const made = knowsMakers(model);
    const columns: Column<CountryTrade>[] = [
      {
        ...names,
        value: (country) => (isLand(country) ? names.value(country) : "Landless"),
        cell: (country) => (isLand(country) ? names.cell?.(country) : "Landless"),
      },
      ...(isWhole
        ? [
            {
              key: "profit",
              head: "Trade profit",
              form: "amount",
              w: 1,
              value: ({ profit }) => profit,
              sum: "add",
              bar: false,
            } satisfies Column<CountryTrade>,
            {
              key: "perCapacity",
              head: "Profit per capacity",
              form: "price",
              w: 1,
              value: perCapacity,
              floor: {
                under: ({ capacity }) => capacity < LITTLE_CAPACITY,
                from: `${LITTLE_CAPACITY} trade capacity`,
              },
              sum: { of: ({ profit }) => profit, per: ({ capacity }) => capacity },
            } satisfies Column<CountryTrade>,
          ]
        : [
            {
              key: "carried",
              head: "Goods traded",
              form: "amount",
              w: 1,
              value: ({ carried }) => carried,
              sum: "add",
              bar: false,
            } satisfies Column<CountryTrade>,
          ]),
      {
        key: "capacity",
        head: isLocal ? "Capacity here" : "Trade capacity",
        form: "amount",
        w: 2,
        value: ({ capacity }) => capacity,
        sum: "add",
      },
      {
        key: "advantage",
        head: isLocal ? "Advantage here" : "Trade advantage",
        form: "amount",
        w: 3,
        value: ({ advantage }) => advantage,
        sum: "add",
      },
      ...(made
        ? [
            {
              key: "output",
              head: "Output",
              form: "amount",
              w: 3,
              value: ({ output }) => output,
              sum: "add",
              bar: false,
            } satisfies Column<CountryTrade>,
            goodText<CountryTrade>(trade, {
              key: "main",
              head: "Main good",
              w: 4,
              of: ({ main }) => main,
            }),
          ]
        : []),
      {
        key: "locations",
        head: "Locations",
        form: "count",
        w: made ? 4 : 3,
        value: ({ locations }) => locations,
        sum: "add",
      },
    ];
    const rows = countryRows(model, flows);
    const landed = rows.filter(isLand);
    const home = landed.find(({ row }) => row === own);
    const isWorld = showsWorld(scope);
    const everywhere = { ...model, scope: worldScope(tables.locations) };
    const all = scope.kind === "world" ? landed : countryRows(everywhere, flows).filter(isLand);
    const x: Axis<CountryTrade> = {
      label: "Trade capacity",
      form: "amount",
      log: true,
      min: axisFloor(LITTLE_CAPACITY, home?.capacity),
      value: ({ capacity }) => capacity,
    };
    const y: Axis<CountryTrade> = {
      label: "Trade profit",
      short: "Profit per capacity",
      unit: "ducats",
      per: "trade capacity",
      form: "price",
      bounded: true,
      value: perCapacity,
    };
    const drawn = isWorld ? landed.filter(({ capacity }) => capacity >= LITTLE_CAPACITY) : landed;
    const count = isWorld ? 5 : landed.length;
    const label = inTurn(
      leaders(drawn, count, ({ capacity }) => capacity),
      leaders(drawn, count, perCapacity),
      leaders(drawn, count, ({ profit }) => (profit < 0 ? -profit : null)),
    );
    const total = (value: (country: CountryTrade) => number) =>
      all.reduce((sum, country) => sum + value(country), 0);
    const average = {
      value: total(({ profit }) => profit) / (total(({ capacity }) => capacity) || 1),
      label: "World average",
    };
    const world = isWorld ? undefined : all;
    return { rows, columns, isWhole, landed, world, x, y, label, average };
  }, [model, tables, scope, flows, own]);

  return (
    <Columns>
      {isWhole && (
        <Scatter
          rows={landed}
          subject="country"
          name={nameOf}
          x={x}
          y={y}
          reference={average}
          missing="without trade capacity"
          label={label}
          world={world}
          own={own}
          open={open.country}
        />
      )}
      <DataTable
        rows={rows}
        columns={columns}
        sort={{ key: isWhole ? "profit" : "carried" }}
        subject="country"
        other
        first={firstRows(scope, rows.length)}
        tail={(country) => !isLand(country)}
        own={own}
      />
    </Columns>
  );
}

function Markets({ model }: { model: TradeModel }) {
  useSet("market", "markets");
  const { tables, scope, markets, inScope, isPart } = model;
  const own = largestMarket(inScope, useOwnCountry(model.tables.countries, model.scope));
  const isWorld = showsWorld(scope);
  const columns = useMemo((): Column<ScopeMarket>[] => {
    const { countries, trade } = tables;
    const people = inScope.reduce((sum, { peopleHere }) => sum + peopleHere, 0);
    return [
      marketColumn(markets, { head: "Markets", unit: "ducats" }),
      countryText(countries, {
        key: "owner",
        head: "Owner",
        w: isPart ? 3 : 2,
        of: ({ owner }) => owner,
      }),
      ...(isPart
        ? [
            {
              key: "here",
              head: "Population",
              form: "people",
              w: 1,
              value: ({ peopleHere }) => peopleHere,
              bar: true,
              cut: { whole: () => people },
            } satisfies Column<ScopeMarket>,
          ]
        : []),
      goodText(trade, { key: "main", head: "Main good", w: 4, of: ({ main }) => main }),
      {
        key: "bought",
        head: "Bought",
        form: "amount",
        w: 1,
        value: ({ bought }) => bought,
        sum: "add",
        bar: false,
      },
      {
        key: "short",
        head: "Unmet demand",
        form: "amount",
        w: 2,
        value: ({ short }) => short,
        sum: "add",
      },
      {
        key: "share",
        head: "% unmet",
        form: "percent",
        w: isPart ? 3 : 5,
        value: ({ short, asked }) => share(short, asked),
        sum: { of: ({ short }) => short, per: ({ asked }) => asked },
      },
      {
        key: "output",
        head: "Output",
        form: "amount",
        w: 3,
        value: ({ output }) => output,
        sum: "add",
      },
      {
        key: "people",
        head: "Population",
        form: "people",
        w: isWorld ? 3 : 4,
        value: ({ people }) => people,
        sum: "add",
      },
      {
        key: "per",
        head: "Bought per 1M capita",
        form: "amount",
        w: 4,
        value: ({ bought, people }) => share(bought * 1e6, people),
        sum: { of: ({ bought }) => bought * 1e6, per: ({ people }) => people },
      },
      {
        key: "locations",
        head: "Locations",
        form: "count",
        w: 4,
        value: ({ locations }) => locations,
        sum: "add",
      },
    ];
  }, [tables, markets, inScope, isPart, isWorld]);

  return (
    <Columns>
      {inScope.length > 0 && <Prices model={model} own={own} />}
      <DataTable
        rows={inScope}
        columns={columns}
        sort={{ key: isPart ? "here" : "bought" }}
        subject="market"
        // Other would add up whole markets.
        other={!isPart}
        own={own}
        empty="No markets here."
      />
    </Columns>
  );
}

type MarketHead = Head & { market: Market };
type GoodHead = Head & { good: Good };

/** Where is which good dear? A press on a cell opens that good in that market. */
function Prices({ model, own }: { model: TradeModel; own: number | null }) {
  const open = useOpen();
  const { tables, inScope, isPart } = model;
  const grid = useMemo(
    () =>
      priceGrid(tables.trade, inScope, model.world, {
        own,
        isOrdered: isPart,
      }),
    [tables, isPart, inScope, model, own],
  );
  const { rows, cols, value } = useMemo(() => {
    const rows = grid.markets.map((market): MarketHead => {
      const { row, ref } = market;
      return {
        row,
        market,
        name: ref.market.name,
        emblem: <Swatch color={ref.colorHex} />,
        open: () => open.market(row),
        ...(grid.lateMarkets.has(market) && { w: 3 as const }),
      };
    });
    const cols = grid.goods.map((good): GoodHead => {
      const { row } = good;
      const { key, name } = tables.trade.goods[row];
      return {
        row,
        good,
        name,
        emblem: <Eu5Icon family="goods" id={key} alt="" size="sm" />,
        ...(grid.lateGoods.has(good) && { w: 3 as const }),
      };
    });
    const value = ({ market }: MarketHead, { good }: GoodHead) => grid.ratio(market, good);
    return { rows, cols, value };
  }, [grid, tables, open]);

  return (
    <ShadedGrid
      title="Prices"
      measure="Price vs. world average"
      rows={rows}
      cols={cols}
      subject="market"
      value={value}
      around={1}
      absent="no price"
      count={inScope.length}
      own={own}
      openCell={(market, good) => open.good(good.row, market.row)}
    />
  );
}
