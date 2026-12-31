import { useMemo } from "react";
import { BreakdownHistory } from "../../history/BreakdownHistory";
import { DataTable } from "@/components/panel/DataTable";
import { Columns, Say, Section, Waiting } from "@/components/panel/Panel";
import { Quiet } from "@/components/panel/names";
import { useSet } from "@/components/panel/set";
import { CountryFlag, goodColumn, MarketName } from "../../panel";
import type { Column } from "@/components/panel/DataTable";
import { marketsByCenter, NONE, sumBy, useTables } from "../../tables";
import type { CountryTab } from "./CountryPanel";
import { buildingKinds, goodsOf } from "./figures";
import type { CountryGood } from "./figures";
import { buildingColumns } from "./parts";

export function GoodsTab(tab: CountryTab) {
  useSet("market", tab.row);
  const countryId = tab.world.countries.id[tab.row];
  const buildings = useTables("buildings")?.buildings;
  return (
    <>
      <Goods {...tab} />
      <Columns>
        <Buildings {...tab} />
        <Markets {...tab} />
      </Columns>
      <BreakdownHistory dimension="building" countryId={countryId} buildings={buildings} />
      <BreakdownHistory dimension="material" countryId={countryId} goods={tab.world.trade.goods} />
    </>
  );
}

function Goods({ world: { trade }, row }: CountryTab) {
  const countryGoods = useTables("countryGoods")?.countryGoods;
  const goods = useMemo(
    () => countryGoods && goodsOf({ countryGoods, trade }, row),
    [countryGoods, trade, row],
  );
  const columns = useMemo((): Column<CountryGood>[] => {
    return [
      goodColumn(trade, {
        head: "Goods",
        unit: "ducats last month",
      }),
      {
        key: "output",
        head: "Output",
        form: "amount",
        w: 1,
        value: (good) => good.output,
        sum: "add",
      },
      {
        key: "share",
        head: "% of world",
        form: "percent",
        w: 1,
        value: (good) => good.units / good.worldUnits,
      },
      { key: "rank", head: "Rank", form: "rank", w: 2, value: (good) => good.rank },
      { key: "paid", head: "World price", form: "price", w: 3, value: (good) => good.paid },
      {
        key: "base",
        head: "% of base price",
        form: "percent",
        w: 3,
        value: ({ paid, basePrice }) => paid && paid / basePrice,
      },
      { key: "units", head: "Units", form: "amount", w: 3, value: (good) => good.units },
    ];
  }, [trade]);
  if (!countryGoods || !goods) return <Waiting title="Goods" />;
  if (!countryGoods.recorded)
    return (
      <Section title="Goods">
        <Say>Saves from before patch 1.3 do not record what each country makes.</Say>
      </Section>
    );
  if (goods.length === 0) return null;
  return <DataTable rows={goods} columns={columns} sort={{ key: "output" }} total other />;
}

/** Kinds at home, and after them what the country owns on the land of others */
function Buildings({ world: { locations }, row }: CountryTab) {
  const buildings = useTables("buildings")?.buildings;
  const kinds = useMemo(() => {
    if (!buildings) return undefined;
    const home: number[] = [];
    const abroad = { row: NONE, levels: 0, workers: 0 };
    buildings.owner.forEach((owner, i) => {
      if (owner !== row) return;
      if (locations.owner[buildings.location[i]] === row) home.push(i);
      else {
        abroad.levels += buildings.levels[i];
        abroad.workers += buildings.workers[i];
      }
    });
    return [...buildingKinds(buildings, home), ...(abroad.levels > 0 ? [abroad] : [])];
  }, [buildings, locations, row]);
  if (!buildings || !kinds) return <Waiting title="Buildings" rows={5} />;
  return (
    <DataTable
      rows={kinds}
      columns={buildingColumns(buildings.kinds)}
      sort={{ key: "levels" }}
      first={5}
      total
      other
      tail={({ row }) => row === NONE}
      empty="No buildings."
    />
  );
}

interface MarketRow {
  row: number;
  locations: number;
  people: number;
  /** People of the whole market */
  of: number;
}

function Markets({ world: { countries, locations, trade }, row }: CountryTab) {
  const refs = useMemo(() => marketsByCenter({ trade, locations }), [trade, locations]);
  const markets = useMemo(() => {
    const size = trade.markets.length;
    const all = sumBy(null, locations.market, size, locations.people);
    const own = Array.from(all, (of, row): MarketRow => ({ row, locations: 0, people: 0, of }));
    locations.owner.forEach((owner, i) => {
      const market = own.at(locations.market[i]);
      if (owner !== row || !market) return;
      market.locations++;
      market.people += locations.people[i];
    });
    return own.filter((market) => market.locations > 0);
  }, [locations, trade, row]);
  /** The owner of the market's center, where that is another country */
  const foreign = (market: number) => {
    const owner = locations.owner[trade.center[market]];
    return owner === row ? undefined : countries.refs.at(owner);
  };
  if (markets.length === 0) return null;
  return (
    <DataTable
      rows={markets}
      subject="market"
      columns={[
        {
          key: "name",
          head: "Markets",
          form: "text",
          w: 1,
          value: ({ row }) => refs[row].market.name,
          cell: ({ row }) => {
            const owner = foreign(row);
            return (
              <>
                <MarketName market={refs[row]} row={row} />
                {/* The market's page links to it. */}
                {owner && (
                  <Quiet>
                    <span className="flex items-center gap-[7px]">
                      <CountryFlag country={owner} size="xs" />
                      {owner.country.name}
                    </span>
                  </Quiet>
                )}
              </>
            );
          },
        },
        {
          key: "locations",
          head: "Locations",
          form: "count",
          w: 1,
          value: (market) => market.locations,
          sum: "add",
        },
        {
          key: "share",
          head: "% of market population",
          form: "percent",
          w: 1,
          value: ({ people, of }) => (of > 0 ? people / of : null),
        },
      ]}
      sort={{ key: "locations" }}
      first={5}
      other
    />
  );
}
