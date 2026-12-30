import { useMemo } from "react";
import type { ReactNode } from "react";
import { addMonths, dayNumber, yearOf } from "@/lib/gameDate";
import type { MarketGoodDetail } from "@/wasm/wasm_eu5";
import { DataTable } from "@/components/panel/DataTable";
import { Facts, Ledger } from "@/components/panel/Facts";
import { Columns, Panel, Say, Section, Waiting } from "@/components/panel/Panel";
import { Series } from "@/components/panel/Series";
import { figure } from "@/components/panel/forms";
import { NameLink } from "@/components/panel/names";
import { useKept } from "@/components/panel/nav";
import { useSet } from "@/components/panel/set";
import { locationColumn, ownerColumn, useOpen } from "../../panel";
import type { Column } from "@/components/panel/DataTable";
import { CampaignBoundary } from "../../history/CampaignBoundary";
import { HistoryCsvButton } from "../../history/csv";
import { useCampaignSaves, useCampaignSeries } from "../../history/useCampaignSeries";
import type { CampaignSaves } from "../../history/useCampaignSeries";
import { useEu5SaveDate } from "../../store";
import { NONE } from "../../tables";
import type { Tables } from "../../tables";
import { useEu5Trigger } from "../../useEu5Trigger";
import { BUYERS, missedBy, sinceTraded, supplySide } from "./figures";
import type { Missed, TradeModel } from "./figures";
import { GoodRoutes } from "./Partners";
import { GoodEmblem, share, SHORT } from "./parts";

/** One good in one market: what fills and empties it, and what it costs */
export function MarketGoodPanel({
  model,
  good,
  market,
}: {
  model: TradeModel;
  good: number;
  market: number;
}) {
  useSet("location", `${good} in ${market}`);
  const open = useOpen();
  const {
    data: detail,
    loading,
    error,
  } = useEu5Trigger((engine) => engine.queries.getMarketGoodDetail(market, good), [market, good]);
  if (error) throw error;
  const { trade, locations } = model.tables;
  const { key, name } = trade.goods[good];
  const basePrice = trade.basePrice[good];
  const cell = useMemo(
    () => trade.good.findIndex((row, i) => row === good && trade.market[i] === market),
    [trade, good, market],
  );
  const places = useMemo(
    () =>
      Array.from(locations.rawMaterial, (_, row) => ({ row })).filter(
        ({ row }) =>
          locations.rawMaterial[row] === good &&
          locations.market[row] === market &&
          locations.owner[row] !== NONE,
      ),
    [locations, good, market],
  );
  const has = cell >= 0;
  const price = has ? trade.price[cell] || null : null;
  const demand = has ? trade.demand[cell] : 0;
  const short = has ? trade.short[cell] : 0;
  const surplus = has ? Math.max(0, trade.supply[cell] - demand) : 0;
  const part = has ? share(short, trade.asked[cell]) : null;
  const ofBase = share(price, basePrice);
  const isShort = short * (price ?? 0) >= 0.05;

  return (
    <Panel
      name={`${name} in ${model.markets[market].ref.market.name} Market`}
      emblem={<GoodEmblem good={key} />}
      help={isShort ? SHORT : undefined}
      scope={<NameLink onOpen={() => open.good(good)}>All markets</NameLink>}
      totals={[
        ...(isShort || surplus <= 0
          ? [
              {
                label: `ducats of unmet demand${isShort && part !== null ? `, ${figure(part, "percent")}` : ""}`,
                value: short * (price ?? 0),
                form: "amount" as const,
              },
            ]
          : []),
        ...(surplus * (price ?? 0) >= 0.05
          ? [
              {
                label: "ducats unsold",
                value: surplus * (price ?? 0),
                form: "amount" as const,
              },
            ]
          : []),
        ...(price === null
          ? []
          : [
              {
                label: `a unit${ofBase === null ? "" : `, ${figure(ofBase, "percent")} of base price`}`,
                value: price,
                form: "price" as const,
              },
            ]),
      ]}
    >
      {!detail ? (
        loading ? (
          <Waiting title="Supply and demand" rows={5} />
        ) : (
          <Say>This market has no {name.toLowerCase()}.</Say>
        )
      ) : (
        <Columns>
          <Flows trade={trade} cell={cell} detail={detail} />
          <History
            good={key}
            marketName={model.markets[market].ref.market.name}
            center={trade.centerId[market]}
            prices={detail.history}
            base={basePrice}
          />
        </Columns>
      )}
      <Columns>
        <GoodRoutes model={model} good={good} market={market} />
        {places.length > 0 && <Places model={model} places={places} />}
      </Columns>
    </Panel>
  );
}

const missedColumns: Column<Missed>[] = [
  { key: "name", head: "Unmet demand", form: "text", w: 1, value: ({ name }) => name },
  { key: "units", head: "Units", form: "amount", w: 1, value: ({ units }) => units },
  {
    key: "share",
    head: "% of demand",
    form: "percent",
    w: 1,
    value: ({ units, demand }) => share(units, demand),
  },
];

function Flows({
  trade,
  cell,
  detail,
}: {
  trade: Tables["trade"];
  cell: number;
  detail: MarketGoodDetail;
}) {
  const missed = useMemo(() => missedBy(detail), [detail]);
  const demand = trade.demand[cell];
  return (
    <div className="[&>*+*]:mt-[22px]">
      <Section title="Supply and demand" unit="Units last month">
        <Ledger
          form="amount"
          sides={[
            supplySide(trade, cell, detail.supplied),
            {
              title: "Demand",
              rows: detail.demanded.map(({ category, amount }) => ({
                label: BUYERS[category] ?? category,
                value: amount,
              })),
              total: demand,
            },
          ]}
        />
        <Facts
          title="Supply and demand"
          rows={[
            { label: "Stockpile", value: trade.stockpile[cell], form: "amount" },
            // One kind of buyer closes the ledger; a table only compares several.
            ...(missed.length === 1
              ? [
                  {
                    label: `Unmet demand, ${missed[0].name.toLowerCase()}`,
                    value: missed[0].units,
                    form: "amount" as const,
                  },
                ]
              : []),
          ]}
        />
      </Section>
      {missed.length > 1 && (
        <DataTable rows={missed} columns={missedColumns} sort={{ key: "units" }} />
      )}
    </div>
  );
}

/** The price in the ten years that this save keeps, and the campaign series across saves */
function History({
  good,
  marketName,
  center,
  prices,
  base,
}: {
  good: string;
  marketName: string;
  center: number;
  prices: number[];
  base: number;
}) {
  const saves = useCampaignSaves();
  return (
    <>
      <Recorded prices={sinceTraded(prices, base)} base={base} />
      {saves && (
        <CampaignBoundary saves={saves} failed={null}>
          <Since saves={saves} good={good} marketName={marketName} center={center} base={base} />
        </CampaignBoundary>
      )}
    </>
  );
}

function Recorded({ prices, base }: { prices: number[]; base: number }): ReactNode {
  const saveDate = useEu5SaveDate();
  if (prices.length < 2) return null;
  // One a month, and the last is the save's.
  const at = prices.map((_, i) => dayNumber(addMonths(saveDate, i - prices.length + 1)));
  return (
    <Section title="Price" unit="Ducats a unit">
      <Series
        at={at}
        lines={[{ name: "Price", values: prices }]}
        form="price"
        reference={{ value: base, label: "Base price" }}
      />
    </Section>
  );
}

const MARKET_GOOD_VIEWS = ["Supply & demand", "Price", "Stockpile"] as const;

function Since({
  saves,
  good,
  marketName,
  center,
  base,
}: {
  saves: CampaignSaves;
  good: string;
  marketName: string;
  center: number;
  base: number;
}) {
  const [view, setView] = useKept<string>("market-good:history", MARKET_GOOD_VIEWS[0]);
  const { at, snapshotIds, lines } = useCampaignSeries(
    saves,
    ["supply", "demand", "price", "stockpile"],
    (metric) => ({
      kind: "marketSeries",
      good,
      centers: [center],
      metric,
    }),
  );
  if (at.length < 2) return null;
  const active = (MARKET_GOOD_VIEWS as readonly string[]).includes(view)
    ? view
    : MARKET_GOOD_VIEWS[0];
  const seriesLines =
    active === "Price"
      ? [{ name: "Price", values: lines.price[0].values }]
      : active === "Stockpile"
        ? [{ name: "Stockpile", values: lines.stockpile[0].values }]
        : [
            { name: "Supply", values: lines.supply[0].values },
            { name: "Demand", values: lines.demand[0].values },
          ];
  return (
    <Section
      title={`Campaign since ${yearOf(at[0])}`}
      choice={{ options: MARKET_GOOD_VIEWS, value: active, onChange: setView }}
      action={
        <HistoryCsvButton
          saves={saves}
          snapshotIds={snapshotIds}
          series={seriesLines.map((line) => ({
            entity: marketName,
            metric: seriesLines.length > 1 ? line.name : undefined,
            values: line.values,
          }))}
          metric={active}
          good={good}
        />
      }
    >
      <Series
        at={at}
        form={active === "Price" ? "price" : "amount"}
        lines={seriesLines}
        reference={active === "Price" ? { value: base, label: "Base price" } : undefined}
      />
    </Section>
  );
}

function Places({ model: { tables }, places }: { model: TradeModel; places: { row: number }[] }) {
  const { locations, countries } = tables;
  const columns = useMemo(
    (): Column<{ row: number }>[] => [
      locationColumn(locations, { head: "Locations" }),
      ownerColumn(countries, locations, 2),
      {
        key: "level",
        head: "RGO level",
        form: "count",
        w: 1,
        value: ({ row }) => locations.rgoLevel[row],
        sum: "add",
        bar: false,
      },
      {
        key: "access",
        head: "Market access",
        form: "percent",
        w: 1,
        value: ({ row }) => locations.marketAccess[row],
      },
    ],
    [locations, countries],
  );
  return (
    <DataTable
      rows={places}
      columns={columns}
      sort={{ key: "level" }}
      subject="location"
      first={5}
      other
    />
  );
}
