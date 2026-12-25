import { useCallback, useMemo } from "react";
import {
  axisFloor,
  Columns,
  countryColumn,
  CountryFlag,
  countryText,
  DataTable,
  firstRows,
  goodColumn,
  goodText,
  marketColumn,
  marketText,
  Panel,
  PanelWaiting,
  Scatter,
  ShadedGrid,
  Swatch,
  useOpen,
  useOwnCountry,
  useSet,
  Waiting,
} from "../../panel";
import type { Axis, Column, Curves, Head } from "../../panel";
import { Eu5Icon } from "../../components/icons/Eu5Icon";
import { useTables, worldBehind } from "../../tables";
import type { Tables } from "../../tables";
import { byCountry, countriesOf, goodRows, goodsOf, inTurn, knowsMakers, leaders } from "./figures";
import type { CountryTrade, Good, GoodRow, Market, TradeModel } from "./figures";
import {
  largestMarket,
  scopeWords,
  share,
  SHORT,
  shortTotal,
  useTrade,
  WHOLE_MARKETS,
} from "./parts";
import { PriceChart } from "./PriceChart";
import { priceGrid } from "./priceGrid";

/** Under this many markets a grid shows no more than the table. */
const FEWEST = 8;

/** What the markets of the scope lack, and who makes and buys what */
export function MarketsPanel() {
  const model = useTrade();
  if (!model) return <PanelWaiting name="Markets" title="Shortages" />;
  const { inScope } = model;
  const total = (value: (market: Market) => number) =>
    inScope.reduce((sum, market) => sum + value(market), 0);
  const short = total((market) => market.short);
  return (
    <Panel
      name="Markets"
      scope={scopeWords(model)}
      help={model.scope.kind === "world" ? undefined : WHOLE_MARKETS}
      totals={[
        {
          label: "ducats bought last month",
          value: total((market) => market.bought),
          form: "ducats",
        },
        shortTotal(
          short,
          share(
            short,
            total((market) => market.asked),
          ),
        ),
      ]}
      tabs={[
        { id: "goods", label: "Goods", body: <Goods model={model} /> },
        { id: "countries", label: "Countries", body: <Countries model={model} /> },
        { id: "markets", label: "Markets", body: <Markets model={model} /> },
      ]}
    />
  );
}

function Goods({ model }: { model: TradeModel }) {
  useSet("market", "goods");
  const { tables, scope, markets, inScope, world } = model;
  const { shortages, goods, lackColumns, columns } = useMemo(() => {
    const { trade, countries } = tables;
    const over = goodsOf(trade, inScope);
    const isWorld = scope.kind === "world";
    const lackColumns: Column<Good>[] = [
      goodColumn(trade, { head: "Shortages", help: SHORT }),
      ...(inScope.length > 1
        ? [
            marketText<Good>(markets, {
              key: "most",
              head: "Most short in",
              w: 2,
              of: (good) => good.mostShort,
            }),
          ]
        : []),
      {
        key: "short",
        head: "Ducats",
        form: "ducats",
        w: 1,
        value: (good) => good.short,
        sum: "add",
        bar: false,
      },
      { key: "units", head: "Units", form: "amount", w: 3, value: (good) => good.shortUnits },
      {
        key: "share",
        head: "% of demand",
        form: "percent",
        w: 1,
        value: (good) => share(good.shortUnits, good.asked),
      },
    ];
    const columns: Column<GoodRow>[] = [
      goodColumn(trade, {
        head: "Goods",
        unit: "ducats",
        help: "% of base price: what buyers paid on average, against the base price.",
      }),
      ...(knowsMakers(model) && (isWorld || scope.countries.length > 1)
        ? [
            countryText<GoodRow>(countries, {
              key: "maker",
              head: "Largest maker",
              w: 2,
              of: (good) => good.maker,
            }),
          ]
        : []),
      {
        key: "output",
        head: "Output",
        form: "ducats",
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
              head: "Surplus",
              form: "ducats",
              w: 2,
              value: (good) => good.surplus,
              sum: "add",
            } satisfies Column<GoodRow>,
          ]),
      {
        key: "base",
        head: "% of base price",
        form: "percent",
        w: 1,
        value: (good) => share(good.paid, trade.basePrice[good.row]),
      },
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
      shortages: over.filter((good) => good.short >= 0.05),
      goods: goodRows(model, over),
      lackColumns,
      columns,
    };
  }, [model, tables, scope, markets, inScope, world]);

  return (
    <Columns>
      <DataTable
        rows={shortages}
        columns={lackColumns}
        sort={{ key: "short" }}
        noun="goods"
        subject="good"
        first={5}
        other
        empty={inScope.length === 0 ? "No market has its center here." : "No shortages."}
      />
      <PriceChart trade={tables.trade} markets={inScope} />
      <DataTable rows={goods} columns={columns} sort={{ key: "output" }} subject="good" other />
    </Columns>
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
    carried: sum(({ carried }) => carried),
    locations: 0,
  };
  const has = landless.output + landless.advantage + landless.capacity + landless.carried > 0;
  return [...all.filter(({ locations }) => locations > 0), ...(has ? [landless] : [])];
}

const isLand = ({ row }: CountryTrade) => row !== WITHOUT_LAND;
/** Trade carried for each ducat of output */
const ofOutput = ({ carried, output }: CountryTrade) => share(carried, output);
/** In the world, the share of a country that makes less says little. */
const LITTLE_OUTPUT = 100;
/** Under this the chart of the world has only stray trades. */
const LITTLE_CARRIED = 0.01;

const equalTrade: Curves<CountryTrade> = {
  label: "Trade carried",
  form: "ducats",
  value: ({ carried }) => carried,
  y: (carried, output) => carried / output,
};

function Countries({ model }: { model: TradeModel }) {
  useSet("country", "countries");
  const flows = useTables("flows")?.flows;
  return flows ? <Traders model={model} flows={flows} /> : <Waiting title="Countries" />;
}

/** Who makes much, and who lives on what others make */
function Traders({ model, flows }: { model: TradeModel; flows: Tables["flows"] }) {
  const open = useOpen();
  const own = useOwnCountry(model.tables.countries, model.scope);
  const { tables, scope } = model;
  const nameOf = useCallback(
    ({ row }: CountryTrade) => tables.countries.refs[row].country.name,
    [tables],
  );
  const { rows, columns, made, landed, world, x, y, label } = useMemo(() => {
    const { countries, trade } = tables;
    const names = countryColumn<CountryTrade>(countries, {
      head: "Countries",
      unit: "ducats",
      help: "Trade carried: what its traders moved last month, at the price where they bought it.",
    });
    const made = knowsMakers(model);
    const columns: Column<CountryTrade>[] = [
      {
        ...names,
        value: (country) => (isLand(country) ? names.value(country) : "Without land"),
        cell: (country) => (isLand(country) ? names.cell?.(country) : "Without land"),
      },
      ...(made
        ? [
            goodText<CountryTrade>(trade, {
              key: "main",
              head: "Main good",
              w: 4,
              of: ({ main }) => main,
            }),
            {
              key: "output",
              head: "Output",
              form: "ducats",
              w: 1,
              value: ({ output }) => output,
              sum: "add",
              bar: false,
            } satisfies Column<CountryTrade>,
          ]
        : []),
      {
        key: "carried",
        head: "Trade carried",
        form: "ducats",
        w: 1,
        value: ({ carried }) => carried,
        sum: "add",
        bar: false,
      },
      ...(made
        ? [
            {
              key: "ofOutput",
              head: "% of output",
              form: "percent",
              w: 2,
              value: ofOutput,
              // Nothing is missing from the row without land.
              cell: (country) => (isLand(country) ? undefined : ""),
              floor: {
                under: ({ output }) => output < LITTLE_OUTPUT,
                from: `${LITTLE_OUTPUT} ducats of output`,
              },
              sum: { of: ({ carried }) => carried, per: ({ output }) => output },
            } satisfies Column<CountryTrade>,
          ]
        : []),
      {
        key: "advantage",
        head: "Advantage",
        form: "amount",
        w: made ? 3 : 2,
        value: ({ advantage }) => advantage,
        sum: "add",
      },
      {
        key: "capacity",
        head: "Capacity",
        form: "amount",
        w: 3,
        value: ({ capacity }) => capacity,
        sum: "add",
      },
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
    const isWorld = scope.kind === "world";
    const behind = worldBehind(tables.locations, scope);
    const world = behind && countryRows({ ...model, scope: behind }, flows).filter(isLand);
    const isCharted = isWorld || world !== undefined;
    const x: Axis<CountryTrade> = {
      label: "Output",
      unit: "ducats",
      form: "ducats",
      log: true,
      min: isCharted ? axisFloor(LITTLE_OUTPUT, home?.output) : undefined,
      value: ({ output }) => output,
    };
    const y: Axis<CountryTrade> = {
      label: "Trade carried, % of output",
      short: "% of output",
      form: "percent",
      log: true,
      min: isCharted ? axisFloor(LITTLE_CARRIED, home && ofOutput(home)) : undefined,
      value: ofOutput,
    };
    const drawn = isWorld ? landed.filter(({ output }) => output >= LITTLE_OUTPUT) : landed;
    const count = isWorld ? 5 : landed.length;
    const label = inTurn(
      leaders(drawn, count, ({ output }) => output),
      leaders(drawn, count, ofOutput),
    );
    return { rows, columns, made, landed, world, x, y, label };
  }, [model, tables, scope, flows, own]);
  const lead = made ? "output" : "carried";

  return (
    <Columns>
      {made && (
        <Scatter
          rows={landed}
          subject="country"
          name={nameOf}
          x={x}
          y={y}
          curves={equalTrade}
          label={label}
          world={world}
          own={own}
          open={open.country}
        />
      )}
      <DataTable
        rows={rows}
        columns={columns}
        sort={{ key: lead }}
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
  const { tables, scope, markets, inScope } = model;
  const own = largestMarket(inScope, useOwnCountry(model.tables.countries, model.scope));
  const isWorld = scope.kind === "world";
  const columns = useMemo((): Column<Market>[] => {
    const { countries, trade } = tables;
    return [
      marketColumn(markets, { head: "Markets", unit: "ducats" }),
      countryText(countries, { key: "owner", head: "Owner", w: 2, of: ({ owner }) => owner }),
      goodText(trade, { key: "main", head: "Main good", w: 4, of: ({ main }) => main }),
      {
        key: "bought",
        head: "Bought",
        form: "ducats",
        w: 1,
        value: ({ bought }) => bought,
        sum: "add",
        bar: false,
      },
      {
        key: "short",
        head: "Short",
        form: "ducats",
        w: 2,
        value: ({ short }) => short,
        sum: "add",
      },
      {
        key: "share",
        head: "% short",
        form: "percent",
        w: 5,
        value: ({ short, asked }) => share(short, asked),
        sum: { of: ({ short }) => short, per: ({ asked }) => asked },
      },
      {
        key: "output",
        head: "Output",
        form: "ducats",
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
        head: "Bought per 1M",
        form: "ducats",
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
  }, [tables, markets, isWorld]);

  return (
    <Columns>
      {inScope.length >= FEWEST && <Prices model={model} own={own} />}
      <DataTable
        rows={inScope}
        columns={columns}
        sort={{ key: "bought" }}
        subject="market"
        other
        own={own}
        empty="No market has its center here."
      />
    </Columns>
  );
}

type MarketHead = Head & { market: Market };
type GoodHead = Head & { good: Good };

/** Where is which good dear? A press on a cell opens that good in that market. */
function Prices({ model, own }: { model: TradeModel; own: number | null }) {
  const open = useOpen();
  const { tables, scope, inScope } = model;
  const grid = useMemo(
    () =>
      priceGrid(tables.trade, inScope, model.world, {
        own,
        players: scope.kind === "players",
      }),
    [tables, scope, inScope, model, own],
  );
  const { rows, cols, value } = useMemo(() => {
    const { refs } = tables.countries;
    const rows = grid.markets.map((market): MarketHead => {
      const { row, ref, owner } = market;
      // A filter asks whose market it is.
      const country = scope.kind === "world" || owner === null ? undefined : refs[owner];
      return {
        row,
        market,
        name: ref.market.name,
        emblem: country ? (
          <CountryFlag country={country} size="xs" />
        ) : (
          <Swatch color={ref.colorHex} />
        ),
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
  }, [grid, tables, scope, open]);

  return (
    <ShadedGrid
      title="Prices"
      measure="Against the average paid"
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
