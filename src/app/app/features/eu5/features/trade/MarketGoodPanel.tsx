import { useMemo } from "react";
import type { ReactNode } from "react";
import { addMonths, dayNumber, yearOf } from "@/features/timeline/date";
import type { MarketGoodDetail } from "@/wasm/wasm_eu5";
import {
  Columns,
  DataTable,
  Facts,
  figure,
  Ledger,
  locationColumn,
  NameLink,
  ownerColumn,
  Panel,
  Say,
  Section,
  Series,
  useKept,
  useOpen,
  useSet,
  Waiting,
} from "../../panel";
import type { Column } from "../../panel";
import { CampaignBoundary } from "../../history/CampaignBoundary";
import { goodPlots } from "../../history/measures";
import { useCampaignSaves, useCampaignSeries } from "../../history/useCampaignSeries";
import type { CampaignSaves } from "../../history/useCampaignSeries";
import { useEu5SaveDate } from "../../store";
import { NONE } from "../../tables";
import type { Tables } from "../../tables";
import { useEu5Trigger } from "../../useEu5Trigger";
import { BUYERS, missedBy, supplySide } from "./figures";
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
                label: `ducats short${isShort && part !== null ? `, ${figure(part, "percent")} of demand` : ""}`,
                value: short * (price ?? 0),
                form: "ducats" as const,
              },
            ]
          : []),
        ...(surplus * (price ?? 0) >= 0.05
          ? [
              {
                label: "ducats in surplus",
                value: surplus * (price ?? 0),
                form: "ducats" as const,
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
  { key: "name", head: "Not delivered", form: "text", w: 1, value: ({ name }) => name },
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
                    label: `Not delivered, ${missed[0].name.toLowerCase()}`,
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

/** Across the saves of a campaign, or else the ten years that this save keeps */
function History({
  good,
  center,
  prices,
  base,
}: {
  good: string;
  center: number;
  prices: number[];
  base: number;
}) {
  const saves = useCampaignSaves();
  const recorded = <Recorded prices={prices} base={base} />;
  if (!saves) return recorded;
  return (
    <CampaignBoundary saves={saves} waiting={recorded} failed={recorded}>
      <Since saves={saves} good={good} center={center} base={base} />
    </CampaignBoundary>
  );
}

const basePrice = (value: number) => ({ value, label: "Base price" });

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
        reference={basePrice(base)}
      />
    </Section>
  );
}

const metrics = goodPlots.flatMap(({ lines }) => lines.map(({ metric }) => metric));

function Since({
  saves,
  good,
  center,
  base,
}: {
  saves: CampaignSaves;
  good: string;
  center: number;
  base: number;
}) {
  const { at, lines } = useCampaignSeries(saves, metrics, (metric) => ({
    kind: "marketSeries",
    good,
    centers: [center],
    metric,
  }));
  const [choice, setChoice] = useKept("since", goodPlots[0].name);
  const plot = goodPlots.find(({ name }) => name === choice) ?? goodPlots[0];
  return (
    <Section
      title={`Since ${yearOf(at[0])}`}
      choice={{ options: goodPlots.map(({ name }) => name), value: plot.name, onChange: setChoice }}
    >
      <Series
        at={at}
        form={plot.form}
        lines={plot.lines.map(({ name, metric }) => ({
          name,
          values: lines[metric][0].values,
        }))}
        reference={plot.form === "price" ? basePrice(base) : undefined}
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
