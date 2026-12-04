import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { cx } from "class-variance-authority";
import { createColumnHelper } from "@/lib/tanstack-table";
import type { AppColumnDef } from "@/lib/tanstack-table";
import { Tooltip } from "@/components/Tooltip";
import type {
  CountryProductionValueRow,
  CountryRef,
  GoodProducerRow,
  GoodProductionData,
  ProductionOverviewData,
  ProductionSelection,
} from "@/wasm/wasm_eu5";
import {
  Eu5DataTable,
  Eu5MapDataTable,
  GameSegmented,
  GameSelect,
  LeaderBar,
  SectionTitle,
  ShareMeter,
  Skeleton,
} from "../../components";
import { Figure } from "../../components/Figure";
import { GoodName } from "../../components/GoodName";
import { Eu5Icon } from "../../components/icons/Eu5Icon";
import { formatExactPercent, formatFixed, formatPercent } from "../../numberFormatting";
import { InsightReadout, InsightReadoutSkeleton, ReadoutFigure } from "../InsightReadout";
import { Eu5InsightEmptyState, Eu5InsightErrorState } from "../Eu5InsightState";
import { CountryLink } from "../profiles/EntityLink";
import { usePanelNav } from "../profiles/PanelNavContext";
import type { ProductionGood } from "../profiles/PanelNavContext";
import { useEu5SelectionTrigger } from "../profiles/useEu5Trigger";

const BACK_LABEL = "Markets";
/** The rows a table shows before "Show all" */
const TOP_ROWS = 10;
/** Unattributed output under this share of the world's is too small to note */
const UNATTRIBUTED_NOTE_MIN = 0.005;
const ALL_GOODS = "__all__";

type ValueBasis = "base" | "world";

/**
 * The Production view of the Markets insight: who made a good last month, or
 * all goods by value. Its rows are countries with exact world figures, so its
 * scope is the world; the selection only marks rows and adds the selection
 * block.
 */
export function MarketsProduction() {
  const { productionGood: good, setProductionGood } = usePanelNav();
  const [basis, setBasis] = useState<ValueBasis>("base");
  const goodKey = good.kind === "good" ? good.key : undefined;

  // The overview also lists the goods for the picker, so it loads in each mode.
  const overviewQuery = useEu5SelectionTrigger((engine) => engine.queries.getProductionOverview());
  const goodQuery = useEu5SelectionTrigger(
    (engine) =>
      goodKey === undefined ? Promise.resolve(null) : engine.queries.getGoodProduction(goodKey),
    [goodKey],
  );

  const overview = overviewQuery.data;
  const error = overviewQuery.error ?? (goodKey !== undefined ? goodQuery.error : undefined);

  const controls = (
    <ProductionControls
      overview={overview}
      good={good}
      onGoodChange={setProductionGood}
      basis={basis}
      onBasisChange={setBasis}
    />
  );

  if (error) {
    return (
      <>
        {controls}
        <Eu5InsightErrorState error={error} />
      </>
    );
  }

  if (!overview) {
    return (
      <>
        {controls}
        <ProductionSkeleton />
      </>
    );
  }

  if (!overview.records.recorded) {
    return (
      <Eu5InsightEmptyState
        title="This patch's saves don't record production by country."
        body="Saves from patch 1.3 on record it."
      />
    );
  }

  if (goodKey === undefined) {
    return (
      <>
        {controls}
        <Dimmed when={overviewQuery.loading}>
          <OverviewView data={overview} basis={basis} />
        </Dimmed>
      </>
    );
  }

  const goodData = goodQuery.data;
  if (!goodData) {
    const name = overview.goods.find((option) => option.good.key === goodKey)?.good.name;
    return (
      <>
        {controls}
        {goodQuery.loading ? (
          <ProductionSkeleton />
        ) : (
          <Eu5InsightEmptyState title={`No one made ${name ?? goodKey} last month.`} body={null} />
        )}
      </>
    );
  }

  return (
    <>
      {controls}
      <Dimmed when={goodQuery.loading}>
        <GoodView data={goodData} />
      </Dimmed>
    </>
  );
}

/** Keeps the previous figures on screen, dimmed, while the next ones load. */
function Dimmed({ when, children }: { when: boolean; children: ReactNode }) {
  return (
    <div
      aria-busy={when || undefined}
      className={cx("flex flex-col gap-4 transition-opacity", when && "opacity-60")}
    >
      {children}
    </div>
  );
}

function ProductionSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true">
      <InsightReadoutSkeleton />
      <div className="flex flex-col">
        {Array.from({ length: TOP_ROWS }).map((_, i) => (
          <div
            key={i}
            className="grid h-[30px] items-center gap-3 border-b border-game-line"
            style={{ gridTemplateColumns: "24px 1fr 96px 64px" }}
          >
            <Skeleton className="h-2.5 rounded-[1px]" />
            <Skeleton className="h-2.5 rounded-[1px]" />
            <Skeleton className="h-2.5 rounded-[1px]" />
            <Skeleton className="h-2.5 rounded-[1px]" />
          </div>
        ))}
      </div>
    </div>
  );
}

function ProductionControls({
  overview,
  good,
  onGoodChange,
  basis,
  onBasisChange,
}: {
  overview: ProductionOverviewData | undefined;
  good: ProductionGood;
  onGoodChange: (good: ProductionGood) => void;
  basis: ValueBasis;
  onBasisChange: (basis: ValueBasis) => void;
}) {
  const value = good.kind === "good" ? good.key : ALL_GOODS;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <GameSelect
        value={value}
        onValueChange={(next) =>
          onGoodChange(next === ALL_GOODS ? { kind: "all" } : { kind: "good", key: next })
        }
        disabled={!overview}
      >
        <GameSelect.Trigger className="w-56" aria-label="Good">
          <GameSelect.Value />
        </GameSelect.Trigger>
        <GameSelect.Content className="max-h-[min(24rem,var(--radix-select-content-available-height))]">
          <GameSelect.Item value={ALL_GOODS}>All goods (value)</GameSelect.Item>
          {overview && overview.goods.length > 0 && <GameSelect.Separator />}
          {overview?.goods.map((option) => (
            <GameSelect.Item key={option.good.key} value={option.good.key}>
              <GoodName good={option.good} />
            </GameSelect.Item>
          ))}
        </GameSelect.Content>
      </GameSelect>
      {good.kind === "all" && (
        <GameSegmented
          value={basis}
          onValueChange={(next) => onBasisChange(next as ValueBasis)}
          aria-label="Value basis"
        >
          <GameSegmented.Item value="base">Base price</GameSegmented.Item>
          <GameSegmented.Item value="world">World price</GameSegmented.Item>
        </GameSegmented>
      )}
    </div>
  );
}

/** The tab's own scope: the world, whatever the selection, which only marks rows. */
function ProductionScopeLine({
  producers,
  highlighted,
}: {
  producers: number;
  highlighted: CountryRef[];
}) {
  const parts = ["World", `${figureCount(producers)} producers`, "last month"];
  if (highlighted.length === 1) {
    parts.push(`${highlighted[0].country.name} highlighted`);
  } else if (highlighted.length > 1) {
    parts.push(`${figureCount(highlighted.length)} countries highlighted`);
  }
  return (
    <p className="font-game-num text-[12px] text-game-ink-500 tabular-nums">{parts.join(" · ")}</p>
  );
}

function figureCount(n: number) {
  return formatFixed(n, 0);
}

function share(part: number, whole: number) {
  return whole > 0 ? part / whole : 0;
}

/* ----------------------------------------------------------------------------
 * By good
 * ------------------------------------------------------------------------- */

type ProducerRow = GoodProducerRow & {
  rank: number;
  units: number;
  share: number;
  /** Units per 1,000 RGO workers, when the country has the good as its raw material */
  rgoYield: number | undefined;
};

type SourceKey = "rgo" | "buildings" | "base";

const SOURCES: { key: SourceKey; label: string; swatch: string }[] = [
  // Fixed slots by key, so a source keeps its color whichever sources a good has.
  { key: "rgo", label: "RGO", swatch: "bg-game-chart-1" },
  { key: "buildings", label: "Buildings", swatch: "bg-game-chart-2" },
  { key: "base", label: "Base production", swatch: "bg-game-chart-3" },
];

function goodSources(data: GoodProductionData): Record<SourceKey, number> {
  return { rgo: data.rgoUnits, buildings: data.buildingUnits, base: data.baseUnits };
}

function GoodView({ data }: { data: GoodProductionData }) {
  const rows = useMemo<ProducerRow[]>(
    () =>
      data.producers.map((row, i) => {
        const units = row.rgo + row.buildings + row.base;
        return {
          ...row,
          rank: i + 1,
          units,
          share: share(units, data.worldUnits),
          rgoYield: row.rgoWorkers > 0 ? row.rgo / row.rgoWorkers : undefined,
        };
      }),
    [data],
  );

  if (rows.length === 0) {
    return <Eu5InsightEmptyState title={`No one made ${data.good.name} last month.`} body={null} />;
  }

  const highlighted = rows.filter((row) => row.highlighted).map((row) => row.country);
  const unattributed = share(data.unattributedUnits, data.worldUnits);

  return (
    <>
      <div className="flex flex-col gap-2">
        <ProductionScopeLine producers={rows.length} highlighted={highlighted} />
        <InsightReadout
          figure={<Figure value={data.worldUnits} />}
          unit={`${data.good.name} made last month`}
        >
          <ReadoutFigure value={<Figure value={rows.length} form="count" />} label="producers" />
          <SourceSplit sources={goodSources(data)} total={data.worldUnits} />
        </InsightReadout>
      </div>
      {data.selection && (
        <SelectionBlock
          selection={data.selection}
          measure={(line) => line.units}
          world={data.worldUnits}
        />
      )}
      <section>
        <SectionTitle>Producers of {data.good.name}</SectionTitle>
        <GoodProducersTable key={data.good.key} data={data} rows={rows} />
      </section>
      {unattributed > UNATTRIBUTED_NOTE_MIN && <UnattributedNote ratio={unattributed} />}
    </>
  );
}

/** Where the world's output came from: a thin bar with a legend of figures, or words. */
function SourceSplit({ sources, total }: { sources: Record<SourceKey, number>; total: number }) {
  const present = SOURCES.filter((source) => sources[source.key] > 0);
  if (present.length === 0 || total <= 0) return null;
  if (present.length === 1) {
    const only = present[0].key;
    const words =
      only === "rgo"
        ? "All from RGOs"
        : only === "buildings"
          ? "All from buildings"
          : "All from base production";
    return <span className="font-game-ui text-[12px] text-game-ink-300">{words}</span>;
  }

  const sum = present.reduce((acc, source) => acc + sources[source.key], 0);
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden="true" className="flex h-1 w-16 gap-px">
        {present.map((source) => (
          <span
            key={source.key}
            className={cx("h-full rounded-[1px]", source.swatch)}
            style={{ width: `${share(sources[source.key], sum) * 100}%` }}
          />
        ))}
      </span>
      <span className="inline-flex flex-wrap items-baseline gap-x-1">
        {present.map((source, i) => (
          <span key={source.key} className="inline-flex items-baseline gap-1 whitespace-nowrap">
            {i > 0 && <span className="text-game-ink-500">·</span>}
            <span
              aria-hidden="true"
              className={cx("inline-block size-2 self-center rounded-[1px]", source.swatch)}
            />
            <span className="font-game-ui text-[12px] text-game-ink-300">{source.label}</span>
            <span className="font-game-num text-[12px] font-medium text-game-ink-100 tabular-nums">
              <Figure value={share(sources[source.key], sum)} form="percent" />
            </span>
          </span>
        ))}
      </span>
    </span>
  );
}

const producerColumns = createColumnHelper<ProducerRow>();

function GoodProducersTable({ data, rows }: { data: GoodProductionData; rows: ProducerRow[] }) {
  const nav = usePanelNav();
  // A link from an insight that a profile opened keeps the profile as the root.
  const backLabel = nav.stack.length === 0 ? BACK_LABEL : undefined;
  const leader = rows[0]?.units ?? 0;

  const columns = useMemo(() => {
    const sources = goodSources(data);
    const present = SOURCES.filter((source) => sources[source.key] > 0);
    // Source columns only when they split the output; one source is the units column.
    const showSources = present.length >= 2;
    // Output per worker is an RGO figure.
    const showYield = data.rgoUnits > 0;
    return [
      rankColumn(producerColumns),
      producerColumns.accessor((row) => row.country.country.name, {
        id: "country",
        sortFn: "name",
        meta: Eu5DataTable.meta({ headerLabel: "Country" }),
        cell: ({ row }) => <CountryCell country={row.original.country} backLabel={backLabel} />,
      }),
      producerColumns.accessor("share", {
        id: "share",
        sortFn: "basic",
        meta: Eu5DataTable.meta({
          headerLabel: "Share of world",
          variant: "num",
          width: 132,
          exact: formatExactPercent,
        }),
        cell: ({ row }) => (
          <ShareCell ratio={row.original.share} lead={row.original.units / leader} />
        ),
      }),
      producerColumns.accessor("units", {
        id: "units",
        sortFn: "basic",
        meta: Eu5DataTable.meta({ headerLabel: "Units", variant: "num", width: 80 }),
        cell: (info) => <FixedCell value={info.getValue()} />,
      }),
      ...(showSources
        ? present.map((source) =>
            producerColumns.accessor(source.key, {
              id: source.key,
              sortFn: "basic",
              meta: Eu5DataTable.meta({
                headerLabel: source.key === "base" ? "Base" : source.label,
                variant: "num",
                width: 80,
              }),
              cell: (info) => <FixedCell value={info.getValue()} />,
            }),
          )
        : []),
      ...(showYield
        ? [
            producerColumns.accessor("rgoYield", {
              id: "rgoYield",
              sortFn: "basic",
              sortUndefined: "last",
              meta: Eu5DataTable.meta({
                headerLabel: "Output / 1K workers",
                variant: "num",
                width: 128,
                term: "rgoOutputPerWorkers",
              }),
              cell: (info) => {
                const value = info.getValue();
                return value === undefined ? (
                  <span className="text-game-ink-500">—</span>
                ) : (
                  <FixedCell value={value} />
                );
              },
            }),
          ]
        : []),
    ];
  }, [data, backLabel, leader]);

  return (
    <TopRowsTable
      rows={rows}
      columns={columns}
      initialSort="units"
      otherFigures={(rest) => ({
        share: rest.reduce((acc, row) => acc + row.share, 0),
        amount: rest.reduce((acc, row) => acc + row.units, 0),
        amountColumn: "units",
      })}
    />
  );
}

/* ----------------------------------------------------------------------------
 * All goods (value)
 * ------------------------------------------------------------------------- */

type ValueRow = CountryProductionValueRow & { rank: number; value: number; share: number };

function OverviewView({ data, basis }: { data: ProductionOverviewData; basis: ValueBasis }) {
  const worldValue = basis === "base" ? data.worldBaseValue : data.worldValue;
  const rows = useMemo<ValueRow[]>(() => {
    const valueOf = (row: CountryProductionValueRow) =>
      basis === "base" ? row.baseValue : row.worldValue;
    return [...data.countries]
      .sort((a, b) => valueOf(b) - valueOf(a))
      .map((row, i) => ({
        ...row,
        rank: i + 1,
        value: valueOf(row),
        share: share(valueOf(row), worldValue),
      }));
  }, [data, basis, worldValue]);

  if (rows.length === 0) {
    return <Eu5InsightEmptyState title="No one made anything last month." body={null} />;
  }

  const highlighted = rows.filter((row) => row.highlighted).map((row) => row.country);
  const unattributed = share(
    basis === "base" ? data.unattributedBaseValue : data.unattributedWorldValue,
    worldValue,
  );
  const basisLabel = basis === "base" ? "base price" : "world price";

  return (
    <>
      <div className="flex flex-col gap-2">
        <ProductionScopeLine producers={rows.length} highlighted={highlighted} />
        <InsightReadout
          figure={<Figure value={worldValue} />}
          unit={`production value last month, at ${basisLabel}`}
        >
          <ReadoutFigure value={<Figure value={rows.length} form="count" />} label="producers" />
          <ReadoutFigure value={<Figure value={data.goods.length} form="count" />} label="goods" />
        </InsightReadout>
      </div>
      {data.selection && (
        <SelectionBlock
          selection={data.selection}
          measure={(line) => (basis === "base" ? line.baseValue : line.worldValue)}
          world={worldValue}
        />
      )}
      <section>
        <SectionTitle>Producers by value</SectionTitle>
        <ValueProducersTable rows={rows} />
      </section>
      {unattributed > UNATTRIBUTED_NOTE_MIN && <UnattributedNote ratio={unattributed} />}
    </>
  );
}

const valueColumns = createColumnHelper<ValueRow>();

function ValueProducersTable({ rows }: { rows: ValueRow[] }) {
  const nav = usePanelNav();
  const backLabel = nav.stack.length === 0 ? BACK_LABEL : undefined;
  const leader = rows[0]?.value ?? 0;

  const columns = useMemo(
    () => [
      rankColumn(valueColumns),
      valueColumns.accessor((row) => row.country.country.name, {
        id: "country",
        sortFn: "name",
        meta: Eu5DataTable.meta({ headerLabel: "Country" }),
        cell: ({ row }) => <CountryCell country={row.original.country} backLabel={backLabel} />,
      }),
      valueColumns.accessor("share", {
        id: "share",
        sortFn: "basic",
        meta: Eu5DataTable.meta({
          headerLabel: "Share of world value",
          variant: "num",
          width: 132,
          exact: formatExactPercent,
        }),
        cell: ({ row }) => (
          <ShareCell ratio={row.original.share} lead={row.original.value / leader} />
        ),
      }),
      valueColumns.accessor("value", {
        id: "value",
        sortFn: "basic",
        meta: Eu5DataTable.meta({ headerLabel: "Value", variant: "num", width: 88 }),
        cell: (info) => <FixedCell value={info.getValue()} />,
      }),
      valueColumns.accessor("goodCount", {
        id: "goodCount",
        sortFn: "basic",
        meta: Eu5DataTable.meta({
          headerLabel: "Goods",
          variant: "num",
          width: 64,
          exact: () => undefined,
        }),
        cell: (info) => (
          <Eu5DataTable.NumericCell>{formatFixed(info.getValue(), 0)}</Eu5DataTable.NumericCell>
        ),
      }),
      valueColumns.display({
        id: "topGoods",
        enableSorting: false,
        meta: Eu5DataTable.meta({ headerLabel: "Top goods", width: 84 }),
        cell: ({ row }) => (
          <span className="inline-flex items-center gap-1 align-middle">
            {row.original.topGoods.map((good) => (
              <span key={good.key} title={good.name} className="inline-flex">
                <Eu5Icon family="goods" id={good.key} alt={good.name} size="sm" />
              </span>
            ))}
          </span>
        ),
      }),
    ],
    [backLabel, leader],
  );

  return (
    <TopRowsTable
      rows={rows}
      columns={columns}
      initialSort="value"
      otherFigures={(rest) => ({
        share: rest.reduce((acc, row) => acc + row.share, 0),
        amount: rest.reduce((acc, row) => acc + row.value, 0),
        amountColumn: "value",
      })}
    />
  );
}

/* ----------------------------------------------------------------------------
 * Shared table parts
 * ------------------------------------------------------------------------- */

function rankColumn<T extends { rank: number }>(helper: ReturnType<typeof createColumnHelper<T>>) {
  // World rank, so a row keeps its place in the world when the table sorts by another column.
  return helper.display({
    id: "rank",
    header: "#",
    enableSorting: false,
    meta: Eu5DataTable.meta({ headerLabel: "#", variant: "num", width: 40 }),
    cell: ({ row }) => (
      <span className="font-game-num text-[12px] text-game-ink-500 tabular-nums">
        {formatFixed(row.original.rank, 0)}
      </span>
    ),
  });
}

function CountryCell({ country, backLabel }: { country: CountryRef; backLabel?: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <CountryLink country={country} aligned backLabel={backLabel} />
      {country.isPlayer && (
        <span className="shrink-0 font-game-ui text-[11px] text-game-ink-300">You</span>
      )}
    </span>
  );
}

function FixedCell({ value }: { value: number }) {
  return <Eu5DataTable.NumericCell>{formatFixed(value, 1)}</Eu5DataTable.NumericCell>;
}

/** A share of the world, with a bar scaled to the leader's */
function ShareCell({ ratio, lead }: { ratio: number; lead: number }) {
  return (
    <span className="flex items-center justify-end gap-2">
      <LeaderBar ratio={lead} className="w-14" />
      <span className="w-12 font-game-num tabular-nums">{formatPercent(ratio)}</span>
    </span>
  );
}

type OtherFigures = { share: number; amount: number; amountColumn: string };

/**
 * The first rows of a ranked table and a summary of the rest, with a control
 * to show them all.
 */
function TopRowsTable<T extends { rank: number; highlighted: boolean; country: CountryRef }>({
  rows,
  columns,
  initialSort,
  otherFigures,
}: {
  rows: T[];
  columns: AppColumnDef<T, any>[];
  initialSort: string;
  otherFigures: (rest: T[]) => OtherFigures;
}) {
  const [expanded, setExpanded] = useState(false);
  const collapsible = rows.length > TOP_ROWS;
  const shown = expanded || !collapsible ? rows : rows.slice(0, TOP_ROWS);
  const rest = collapsible && !expanded ? rows.slice(TOP_ROWS) : [];
  const other = rest.length > 0 ? otherFigures(rest) : undefined;

  const summary = collapsible ? (
    <Eu5DataTable.SummaryRow>
      {columns.map((column) => {
        const id = column.id;
        if (id === "country") {
          return (
            <Eu5DataTable.SummaryCell key={id}>
              <span className="flex items-center justify-between gap-2">
                {other ? (
                  <span className="font-game-ui text-[12px] text-game-ink-500">
                    Other · {formatFixed(rest.length, 0)} countries
                  </span>
                ) : (
                  <span className="font-game-ui text-[12px] text-game-ink-500">
                    All {formatFixed(rows.length, 0)} countries
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setExpanded((open) => !open)}
                  className="cursor-pointer border-0 bg-transparent p-0 font-game-ui text-[12px] text-game-ink-300 hover:text-game-ink-100"
                >
                  {expanded ? `Show top ${TOP_ROWS}` : "Show all"}
                </button>
              </span>
            </Eu5DataTable.SummaryCell>
          );
        }
        if (other && id === "share") {
          return (
            <Eu5DataTable.SummaryCell key={id} variant="num">
              <span className="text-game-ink-500">
                <Figure value={other.share} form="percent" />
              </span>
            </Eu5DataTable.SummaryCell>
          );
        }
        if (other && id === other.amountColumn) {
          return (
            <Eu5DataTable.SummaryCell key={id} variant="num">
              <span className="text-game-ink-500">{formatFixed(other.amount, 1)}</span>
            </Eu5DataTable.SummaryCell>
          );
        }
        return <Eu5DataTable.SummaryCell key={id ?? undefined} />;
      })}
    </Eu5DataTable.SummaryRow>
  ) : undefined;

  return (
    <Eu5MapDataTable
      className="w-full"
      columns={columns}
      data={shown}
      initialSorting={[{ id: initialSort, desc: true }]}
      isRowInFilter={(row) => row.highlighted}
      getRowHoverTarget={(row) => ({ kind: "country", countryIdx: row.country.country.key })}
      tableOptions={{ getRowId: (row) => String(row.country.country.key) }}
      summary={summary}
    />
  );
}

function UnattributedNote({ ratio }: { ratio: number }) {
  return (
    <p className="font-game-ui text-[12px] text-game-ink-500">
      <span className="font-game-num tabular-nums">{formatPercent(ratio)}</span> of world output is
      not attributed to a country (countries that changed hands this month)
    </p>
  );
}

/* ----------------------------------------------------------------------------
 * Selection block
 * ------------------------------------------------------------------------- */

type SelectionLine = { units: number; baseValue: number; worldValue: number };

/**
 * The selection's part of the world, whole first: the markets centred in it,
 * then the selected countries (or the players). Both are exact.
 */
function SelectionBlock({
  selection,
  measure,
  world,
}: {
  selection: ProductionSelection;
  measure: (line: SelectionLine) => number;
  world: number;
}) {
  const { markets, countries } = selection;
  const marketAmount = markets ? measure(markets) : 0;
  const showMarkets = markets !== undefined && markets.markets.length > 0;
  const showCountries = countries !== undefined && countries.countries.length > 0;
  if (!showMarkets && !showCountries) return null;

  let containment: ReactNode = null;
  if (showCountries && showMarkets) {
    const ratio = share(measure(countries), marketAmount);
    containment =
      countries.withinMarkets && marketAmount > 0 && ratio <= 1 ? (
        <>
          {" · "}
          <Figure value={ratio} form="percent" /> of these markets
        </>
      ) : (
        <span className="font-game-ui text-game-ink-500">
          {" "}
          · also produces outside these markets
        </span>
      );
  }

  return (
    <div className="flex flex-col">
      {showMarkets && (
        <SelectionRow
          label={`${figureCount(markets.markets.length)} ${markets.markets.length === 1 ? "market" : "markets"} centred here`}
          names={markets.markets.map((market) => market.market.name)}
          amount={marketAmount}
          world={world}
        />
      )}
      {showCountries && (
        <SelectionRow
          label={countriesLabel(countries.players, countries.countries)}
          names={
            countries.countries.length > 1
              ? countries.countries.map((country) => country.country.name)
              : undefined
          }
          amount={measure(countries)}
          world={world}
          extra={containment}
        />
      )}
      {showMarkets && showCountries && (
        <p className="pt-1 font-game-ui text-[12px] text-game-ink-500">
          Countries are measured by everything they make; markets by what is made in them.
        </p>
      )}
    </div>
  );
}

function countriesLabel(players: boolean, countries: CountryRef[]) {
  if (players) {
    return countries.length === 1
      ? `You (${countries[0].tag})`
      : `You · ${figureCount(countries.length)} countries`;
  }
  return countries.length === 1
    ? `Selected: ${countries[0].country.name}`
    : `Selected: ${figureCount(countries.length)} countries`;
}

function SelectionRow({
  label,
  names,
  amount,
  world,
  extra,
}: {
  label: string;
  /** The names behind the label, in its tooltip */
  names?: string[];
  amount: number;
  world: number;
  extra?: ReactNode;
}) {
  const ratio = share(amount, world);
  const labelNode = (
    <span
      tabIndex={names ? 0 : undefined}
      className={cx(
        "min-w-0 truncate font-game-ui text-[12px] text-game-ink-100",
        names &&
          "cursor-help underline decoration-game-ink-rule decoration-dotted underline-offset-2 hover:decoration-game-ink-100",
      )}
    >
      {label}
    </span>
  );
  return (
    <div className="grid min-h-7 grid-cols-[minmax(0,12rem)_80px_minmax(0,1fr)] items-center gap-x-3 border-b border-game-line py-1 last:border-b-0">
      {names ? (
        <Tooltip>
          <Tooltip.Trigger asChild>{labelNode}</Tooltip.Trigger>
          <Tooltip.Content side="top" className="max-w-72 text-xs">
            {names.join(", ")}
          </Tooltip.Content>
        </Tooltip>
      ) : (
        labelNode
      )}
      <ShareMeter ratio={ratio} />
      <span className="font-game-num text-[12px] text-game-ink-100 tabular-nums">
        <Figure value={amount} />
        {" · "}
        <Figure value={ratio} form="percent" />
        <span className="font-game-ui text-game-ink-300"> of world</span>
        {extra}
      </span>
    </div>
  );
}
