import { useCallback, useDeferredValue, useMemo } from "react";
import { cx } from "class-variance-authority";
import { atlasTextButton } from "@/components/atlas/buttons";
import { yearOf } from "@/lib/gameDate";
import { formatInt } from "@/lib/format";
import type { MarketMetric } from "@/wasm/wasm_eu5";
import { CampaignBoundary } from "../../history/CampaignBoundary";
import { HistoryCsvButton, indexedValues } from "../../history/csv";
import { HistoryPicker } from "../../history/HistoryPicker";
import type { PickerItem } from "../../history/HistoryPicker";
import { useCampaignQuery, useCampaignSaves } from "../../history/useCampaignSeries";
import type { CampaignSaves } from "../../history/useCampaignSeries";
import { DataTable } from "@/components/panel/DataTable";
import { Columns, Panel, Say, Section } from "@/components/panel/Panel";
import { Multiples } from "@/components/panel/Series";
import { figure } from "@/components/panel/forms";
import { Swatch } from "@/components/panel/names";
import { useKept } from "@/components/panel/nav";
import { useNarrowed, useSet } from "@/components/panel/set";
import {
  countryColumn,
  firstRows,
  locationColumn,
  ofSubjects,
  ownerColumn,
  PanelWaiting,
  useOpen,
  useOwnCountry,
} from "../../panel";
import type { Column } from "@/components/panel/DataTable";
import type { Total } from "@/components/panel/Panel";
import type { SmallChart } from "@/components/panel/Series";
import { PaintButton, useIsPainted } from "../../paint";
import { byCountry, NONE } from "../../tables";
import { goodsOf, knowsMakers, mainSource, makersOf, tradersOf } from "./figures";
import type { Maker, Trader, TradeModel } from "./figures";
import { MarketGoodPanel } from "./MarketGoodPanel";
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
  const price = trade.averagePaid[good] || null;
  const isOnMap = useIsPainted({ kind: "price", good: key });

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
        isOnMap ? ({ color }) => color : undefined,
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
  }, [markets, good, isShort, isOnMap]);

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
      action={
        price !== null && (
          <PaintButton label="Show price on map" paint={{ kind: "price", good: key }} />
        )
      }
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
                      form: "amount",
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
              { label: ducatsMade, value: 0, form: "amount" },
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
      <GoodCampaignHistory model={model} good={good} chosen={chosen} own={own} />
    </Panel>
  );
}

const MARKET_METRICS: readonly { label: string; metric: Exclude<MarketMetric, "totalTaken"> }[] = [
  { label: "Price", metric: "price" },
  { label: "Supply", metric: "supply" },
  { label: "Demand", metric: "demand" },
  { label: "Stockpile", metric: "stockpile" },
];
const MARKET_PICK_LIMIT = 6;
const DEFAULT_MARKETS = 4;

function GoodCampaignHistory({
  model,
  good,
  chosen,
  own,
}: {
  model: TradeModel;
  good: number;
  chosen: readonly Trader[];
  own: number | null;
}) {
  const saves = useCampaignSaves();
  if (!saves) return null;
  return (
    <CampaignBoundary
      saves={saves}
      waiting={<div className="h-[132px]" />}
      failed={<Say>Could not read market history from earlier saves.</Say>}
    >
      <GoodCampaignHistoryBody saves={saves} model={model} good={good} chosen={chosen} own={own} />
    </CampaignBoundary>
  );
}

function GoodCampaignHistoryBody({
  saves,
  model,
  good,
  chosen,
  own,
}: {
  saves: CampaignSaves;
  model: TradeModel;
  good: number;
  chosen: readonly Trader[];
  own: number | null;
}) {
  const open = useOpen();
  const { trade } = model.tables;
  const goodKey = trade.goods[good].key;
  const metricLabels = useMemo(() => MARKET_METRICS.map((m) => m.label), []);
  const [metricLabel, setMetricLabel] = useKept(`good-history:${goodKey}:metric`, metricLabels[0]);
  const [pickedCenters, setPickedCenters] = useKept<number[]>(
    `good-history:${goodKey}:markets`,
    [],
  );
  const [indexed, setIndexed] = useKept(`good-history:${goodKey}:indexed`, false);
  const choiceValue = metricLabels.includes(metricLabel) ? metricLabel : metricLabels[0];
  const shownLabel = useDeferredValue(choiceValue);
  const shownPicked = useDeferredValue(pickedCenters);
  const active = MARKET_METRICS.find((m) => m.label === shownLabel) ?? MARKET_METRICS[0];

  const rowByCenter = useMemo(() => {
    const map = new Map<number, number>();
    trade.centerId.forEach((center, row) => map.set(center, row));
    return map;
  }, [trade.centerId]);

  const defaultCenters = useMemo(() => {
    const ranked = chosen
      .toSorted((a, b) => Math.max(b.deficit, b.surplus) - Math.max(a.deficit, a.surplus))
      .slice(0, DEFAULT_MARKETS)
      .map(({ row }) => trade.centerId[row]);
    if (own !== null) {
      const ownCenter = trade.centerId[own];
      if (!ranked.includes(ownCenter)) ranked.unshift(ownCenter);
    }
    return ranked.slice(0, DEFAULT_MARKETS);
  }, [chosen, own, trade.centerId]);

  const centers = shownPicked.length > 0 ? shownPicked : defaultCenters;
  const includeWeighted = active.metric === "price" && centers.length > 1;

  const queries = useMemo(
    () => ({
      catalog: { kind: "analyticsCatalog" as const },
      series: {
        kind: "marketSeries" as const,
        good: goodKey,
        centers,
        metric: active.metric,
      },
      weighted: includeWeighted
        ? {
            kind: "marketWeightedPrice" as const,
            good: goodKey,
            centers,
          }
        : null,
    }),
    [goodKey, centers, active.metric, includeWeighted],
  );
  const data = useCampaignQuery(saves, queries);
  const at = useMemo(
    () => data.snapshotIds.map((id) => saves.dates[id]),
    [data.snapshotIds, saves.dates],
  );

  const { pickerItems, nameByCenter } = useMemo(() => {
    const nameByCenter = new Map<number, string>();
    const pickerItems: PickerItem[] = data.result.catalog.markets
      .map(({ center, name }) => {
        const row = rowByCenter.get(center);
        const market = row !== undefined ? model.markets[row] : undefined;
        const label = market?.ref.market.name ?? name;
        nameByCenter.set(center, label);
        return {
          id: center,
          name: label,
          emblem: market ? <Swatch color={market.ref.colorHex} /> : undefined,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    return { pickerItems, nameByCenter };
  }, [data.result.catalog.markets, rowByCenter, model.markets]);

  const { charts, rawSeries } = useMemo(() => {
    const rawSeries: { entity: string; values: (number | null)[] }[] = [];
    const marketLines: SmallChart[] = data.result.series.map(({ key: center, values }) => {
      const row = rowByCenter.get(center);
      const market = row !== undefined ? model.markets[row] : undefined;
      const name = market?.ref.market.name ?? nameByCenter.get(center) ?? `Location ${center}`;
      const raw = values.map((v) => v ?? null);
      rawSeries.push({ entity: name, values: raw });
      return {
        row: row ?? -center - 2,
        name,
        emblem: market ? <Swatch color={market.ref.colorHex} /> : undefined,
        open: row !== undefined ? () => open.good(good, row) : undefined,
        strong: row !== undefined && row === own,
        values: indexedValues(raw, indexed),
      };
    });
    if (data.result.weighted) {
      const rawWeighted = data.result.weighted.map((v) => v ?? null);
      if (rawWeighted.some((v) => v !== null)) {
        rawSeries.unshift({ entity: "Combined (weighted)", values: rawWeighted });
        marketLines.unshift({
          row: -1,
          name: "Combined (weighted)",
          strong: true,
          values: indexedValues(rawWeighted, indexed),
        });
      }
    }
    return { charts: marketLines, rawSeries };
  }, [data.result, rowByCenter, model.markets, nameByCenter, open, good, own, indexed]);

  if (at.length < 2) return null;
  const form = indexed ? "amount" : active.metric === "price" ? "price" : "amount";

  return (
    <Section
      title={`Markets since ${yearOf(at[0])}`}
      choice={{ options: metricLabels, value: choiceValue, onChange: setMetricLabel }}
      wide
      action={
        <>
          <button
            type="button"
            aria-pressed={indexed}
            title="Scale each market so its first save equals 100"
            className={cx(atlasTextButton, indexed && "font-semibold text-ink")}
            onClick={() => setIndexed(!indexed)}
          >
            First save = 100
          </button>
          <HistoryPicker
            label="Compare markets"
            trigger={pickedCenters.length > 0 ? `Markets (${pickedCenters.length})` : "Markets"}
            searchPlaceholder="Search markets..."
            emptyText="No markets match."
            items={pickerItems}
            selected={pickedCenters}
            limit={MARKET_PICK_LIMIT}
            onChange={setPickedCenters}
          />
          <HistoryCsvButton
            saves={saves}
            snapshotIds={data.snapshotIds}
            series={rawSeries}
            metric={active.label}
            good={goodKey}
            indexed={indexed}
          />
        </>
      }
    >
      {charts.length > 0 ? (
        <Multiples at={at} form={form} lines={charts} />
      ) : (
        <Say>Select markets to compare this good across saves.</Say>
      )}
    </Section>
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
