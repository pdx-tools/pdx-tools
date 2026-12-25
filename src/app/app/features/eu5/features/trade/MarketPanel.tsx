import { useMemo } from "react";
import {
  Columns,
  countryColumn,
  DataTable,
  goodColumn,
  goodText,
  locationColumn,
  NameLink,
  ownerColumn,
  Panel,
  PanelWaiting,
  Swatch,
  useOpen,
  useSet,
  Waiting,
} from "../../panel";
import type { Column } from "../../panel";
import { NONE, POP_TYPES, popGroups, rankOf, useTables } from "../../tables";
import type { PopGroup, Tables } from "../../tables";
import { goodsOf, inTurn, leaders } from "./figures";
import type { Good, Market, TradeModel } from "./figures";
import { carriedIn, pricesOf } from "./flows";
import { TradesWith } from "./Partners";
import { share, SHORT, shortTotal, useTrade } from "./parts";
import { PriceChart } from "./PriceChart";
import { RgoScatter } from "./RgoScatter";

/** One market as a whole, whatever the selection is */
export function MarketPanel({ row }: { row: number }) {
  const model = useTrade();
  const open = useOpen();
  if (!model) return <PanelWaiting name="Market" title="Goods" />;
  const { tables, markets } = model;
  const market = markets[row];
  const { ref, owner } = market;
  const body = { model, market };
  return (
    <Panel
      name={`${ref.market.name} Market`}
      emblem={<Swatch color={ref.colorHex} className="size-7" />}
      scope={
        // The center has the name of its market, and stands first among the locations.
        owner !== null && (
          <NameLink land={{ kind: "country", row: owner }} onOpen={() => open.country(owner)}>
            {tables.countries.refs[owner].country.name}
          </NameLink>
        )
      }
      totals={[
        {
          label: "ducats bought last month",
          value: market.bought,
          form: "ducats",
          rank: rankOf(
            markets.map(({ bought }) => bought),
            row,
          ),
        },
        shortTotal(market.short, share(market.short, market.asked)),
      ]}
      tabs={[
        { id: "goods", label: "Goods", body: <Goods {...body} /> },
        { id: "people", label: "People", body: <People {...body} /> },
        { id: "locations", label: "Locations", body: <Locations {...body} /> },
        { id: "countries", label: "Countries", body: <Countries {...body} /> },
      ]}
    />
  );
}

type Body = { model: TradeModel; market: Market };

function Goods({ model, market }: Body) {
  const { tables } = model;
  useSet("market", `${market.row} goods`);
  const markets = useMemo(() => [market], [market]);
  const { goods, lackColumns, columns } = useMemo(() => {
    const { trade } = tables;
    const priceIn = pricesOf(trade);
    const price = ({ row }: Good) => priceIn(market.row, row);
    const ofBase = (good: Good) => share(price(good), trade.basePrice[good.row]);
    const ducats = (key: string, head: string, w: 1 | 2 | 3, value: (good: Good) => number) =>
      ({ key, head, form: "ducats", w, value, sum: "add", bar: false }) satisfies Column<Good>;
    const lackColumns: Column<Good>[] = [
      goodColumn(trade, { head: "Shortages", help: SHORT, market: market.row }),
      ducats("short", "Ducats", 1, ({ short }) => short),
      { key: "units", head: "Units", form: "amount", w: 2, value: ({ shortUnits }) => shortUnits },
      { key: "price", head: "Price", form: "price", w: 2, value: price },
      { key: "base", head: "% of base price", form: "percent", w: 3, value: ofBase },
      {
        key: "share",
        head: "% of demand",
        form: "percent",
        w: 1,
        value: ({ shortUnits, asked }) => share(shortUnits, asked),
      },
    ];
    const columns: Column<Good>[] = [
      goodColumn(trade, { head: "Goods", unit: "ducats", market: market.row }),
      ducats("output", "Output", 1, ({ output }) => output),
      ducats("exports", "Exports", 1, ({ exports }) => exports),
      ducats("imports", "Imports", 2, ({ imports }) => imports),
      ducats("surplus", "Surplus", 3, ({ surplus }) => surplus),
      { key: "price", head: "Price", form: "price", w: 3, value: price },
      { key: "base", head: "% of base price", form: "percent", w: 2, value: ofBase },
    ];
    const goods = goodsOf(trade, markets).filter(
      ({ made, demanded, surplus }) => made > 0 || demanded > 0 || surplus > 0,
    );
    return { goods, lackColumns, columns };
  }, [tables, market, markets]);
  const shortages = useMemo(() => goods.filter(({ short }) => short >= 0.05), [goods]);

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
        empty="No shortages."
      />
      <PriceChart trade={tables.trade} markets={markets} market={market.row} />
      <div className="grid gap-y-[22px]">
        <DataTable rows={goods} columns={columns} sort={{ key: "output" }} subject="good" other />
        <TradesWith model={model} market={market.row} />
      </div>
    </Columns>
  );
}

function People({ model: { tables }, market }: Body) {
  useSet("market", `${market.row} people`);
  const pops = useTables("pops")?.pops;
  const types = useMemo(() => {
    const { market: marketOf } = tables.locations;
    return pops && popGroups(pops, "kind", (location) => marketOf[location] === market.row);
  }, [pops, tables, market]);
  const columns = useMemo((): Column<PopGroup>[] => {
    const { market: marketOf } = tables.locations;
    const world = pops ? popGroups(pops, "kind", (location) => marketOf[location] !== NONE) : [];
    const inWorld = new Map(world.map(({ row, people }) => [row, people]));
    const sum = (groups: readonly PopGroup[]) =>
      groups.reduce((sum, { people }) => sum + people, 0);
    const [here, everywhere] = [sum(types ?? []), sum(world)];
    return [
      { key: "name", head: "Pop types", form: "text", w: 1, value: ({ row }) => POP_TYPES[row] },
      {
        key: "people",
        head: "People",
        form: "people",
        w: 1,
        value: ({ people }) => people,
        sum: "add",
      },
      {
        key: "share",
        head: "% of market",
        form: "percent",
        w: 1,
        value: ({ people }) => share(people, here),
        sum: "add",
      },
      {
        key: "world",
        head: "World",
        form: "percent",
        w: 2,
        value: ({ row }) => share(inWorld.get(row) ?? 0, everywhere),
        sum: "add",
      },
    ];
  }, [tables, pops, types]);

  return types ? (
    <DataTable
      rows={types}
      columns={columns}
      sort={{ key: "people" }}
      total
      empty="Nobody lives here."
    />
  ) : (
    <Waiting title="Pop types" rows={8} />
  );
}

type Place = { row: number };

function Locations({ model: { tables }, market }: Body) {
  useSet("location", `${market.row} locations`);
  const { locations, trade, countries } = tables;
  const center = trade.center[market.row];
  const { rows, columns, label } = useMemo(() => {
    const rows: Place[] = [];
    locations.market.forEach((of, row) => {
      if (of === market.row && locations.owner[row] !== NONE) rows.push({ row });
    });
    const people = ({ row }: Place) => locations.people[row];
    const level = ({ row }: Place) => locations.rgoLevel[row];
    const isRural = ({ row }: Place) => locations.rank[row] === 0;
    const columns: Column<Place>[] = [
      locationColumn(locations, { head: "Locations" }),
      ownerColumn(countries, locations, 3),
      goodText(trade, {
        key: "material",
        head: "Raw material",
        w: 1,
        market: market.row,
        of: ({ row }) => locations.rawMaterial[row],
      }),
      { key: "level", head: "RGO level", form: "count", w: 1, value: level, bar: false },
      {
        key: "access",
        head: "Market access",
        form: "percent",
        w: 2,
        value: ({ row }) => locations.marketAccess[row],
      },
      {
        key: "development",
        head: "Development",
        form: "amount",
        w: 4,
        value: ({ row }) => locations.development[row],
      },
      { key: "people", head: "Population", form: "people", w: 2, value: people },
    ];
    return {
      rows,
      columns,
      // Many people on a small RGO, and the largest ones
      label: inTurn(
        leaders(rows, 5, (place) => (level(place) <= 2 && isRural(place) ? people(place) : null)),
        leaders(rows, 3, level),
      ),
    };
  }, [locations, trade, countries, market]);

  return (
    <Columns>
      <RgoScatter locations={locations} rows={rows} label={label} own={center} />
      <DataTable
        rows={rows}
        columns={columns}
        sort={{ key: "level" }}
        subject="location"
        own={center}
      />
    </Columns>
  );
}

interface Trader {
  row: number;
  /** Ducats of goods that it brought or took last month, at the market's prices */
  carried: number;
  /** Null for a country that has land here and no record as a trader */
  advantage: number | null;
  capacity: number | null;
  people: number;
  locations: number;
}

/** The countries that trade in a market or have land in it */
function tradersIn(
  { trade, locations }: Pick<Tables, "trade" | "locations">,
  market: number,
  /** By country row */
  carried: ArrayLike<number>,
): Trader[] {
  const traders = new Map<number, Trader>();
  const of = (row: number) => {
    let trader = traders.get(row);
    if (!trader) {
      trader = {
        row,
        carried: carried[row],
        advantage: null,
        capacity: null,
        people: 0,
        locations: 0,
      };
      traders.set(row, trader);
    }
    return trader;
  };
  trade.merchantMarket.forEach((row, i) => {
    if (row !== market) return;
    const trader = of(trade.merchantCountry[i]);
    trader.advantage = trade.merchantPower[i];
    trader.capacity = trade.merchantCapacity[i];
  });
  locations.market.forEach((row, i) => {
    if (row !== market || locations.owner[i] === NONE) return;
    const trader = of(locations.owner[i]);
    trader.people += locations.people[i];
    trader.locations += 1;
  });
  Array.from(carried).forEach((ducats, row) => ducats > 0 && of(row));
  return [...traders.values()];
}

function Countries({ model: { tables }, market }: Body) {
  useSet("country", `${market.row} countries`);
  const flows = useTables("flows")?.flows;
  const shown = useMemo(() => {
    if (!flows) return undefined;
    const carried = carriedIn(tables.trade, flows, market.row, tables.countries.id.length);
    const all = carried.reduce((sum, ducats) => sum + ducats, 0);
    const part = (trader: Trader) => share(trader.carried, all);
    const columns: Column<Trader>[] = [
      countryColumn(tables.countries, {
        head: "Countries",
        unit: "ducats",
        help: "What its traders brought and took last month, at this market’s prices.",
      }),
      {
        key: "carried",
        head: "Brought and taken",
        form: "ducats",
        w: 1,
        value: ({ carried }) => carried,
        sum: "add",
      },
      {
        key: "part",
        head: "% of trade",
        form: "percent",
        w: 1,
        value: part,
        sum: { of: (trader) => part(trader) ?? 0 },
      },
      {
        key: "advantage",
        head: "Trade advantage",
        form: "amount",
        w: 3,
        value: ({ advantage }) => advantage,
      },
      {
        key: "capacity",
        head: "Capacity",
        form: "amount",
        w: 3,
        value: ({ capacity }) => capacity,
        sum: { of: ({ capacity }) => capacity ?? 0 },
      },
      {
        key: "people",
        head: "Population",
        form: "people",
        w: 3,
        value: ({ people }) => people,
        sum: "add",
      },
      {
        key: "locations",
        head: "Locations",
        form: "count",
        w: 3,
        value: ({ locations }) => locations,
        sum: "add",
      },
    ];
    return { rows: tradersIn(tables, market.row, carried), columns };
  }, [tables, flows, market]);
  if (!shown) return <Waiting title="Countries" />;
  return (
    <DataTable
      rows={shown.rows}
      columns={shown.columns}
      sort={{ key: "carried" }}
      subject="country"
      other
      own={market.owner}
    />
  );
}
