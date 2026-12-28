import { formatInt } from "@/lib/format";
import { useMemo } from "react";
import type { ReactNode } from "react";
import { cx } from "class-variance-authority";
import { createColumnHelper } from "@/lib/tanstack-table";
import type { AppColumnDef, AppTable } from "@/lib/tanstack-table";
import { Tooltip } from "@/components/Tooltip";
import { divergingPoles, seriesColor } from "@/components/viz/echartsTheme";
import type { GoodRef, ProductionGoodRow } from "@/wasm/wasm_eu5";
import { Eu5DataTable, Eu5MapDataTable, GameSegmented } from "../../components";
import { limitRows } from "../../components/Eu5DataTable";
import type { RowLimit } from "../../components/Eu5DataTable";
import { EntityName, entityLinkControl } from "../../components/EntityName";
import { Figure } from "../../components/Figure";
import { Eu5InsightEmptyState } from "../Eu5InsightState";
import { Eu5Icon } from "../../components/icons/Eu5Icon";
import type { Eu5MapHoverTarget } from "../../useEu5MapHoverTarget";
import { formatExactPercent, formatFixed, formatPercent, formatRank } from "../../numberFormatting";
import { usePanelNav, useTableExpanded } from "../profiles/PanelNavContext";
import type { GoodOrigin, ProductionBasis } from "../profiles/PanelNavContext";

/** The rows a ranked table shows before "Show all" */
export const TOP_ROWS = 10;

export function share(part: number, whole: number) {
  return whole > 0 ? part / whole : 0;
}

/* ----------------------------------------------------------------------------
 * Sources
 * ------------------------------------------------------------------------- */

export type Sources = { rgo: number; buildings: number; base: number };

const SOURCES: { key: keyof Sources; label: string; color: string }[] = [
  // Fixed slots by key, so a source keeps its color whichever sources a good has.
  { key: "rgo", label: "RGOs", color: seriesColor(0) },
  { key: "buildings", label: "Buildings", color: seriesColor(1) },
  { key: "base", label: "Base production", color: seriesColor(2) },
];

/** Where output came from, as a legend of shares: for a readout. */
export function SourceSplit({ sources }: { sources: Sources }) {
  const total = sources.rgo + sources.buildings + sources.base;
  const present = SOURCES.filter((source) => sources[source.key] > 0);
  if (present.length === 0 || total <= 0) return null;
  if (present.length === 1) {
    return (
      <span className="font-game-ui text-[12px] text-game-ink-300">
        All from {present[0].label.toLowerCase()}
      </span>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-1">
      {present.map((source, i) => (
        <span key={source.key} className="inline-flex items-baseline gap-1 whitespace-nowrap">
          {i > 0 && <span className="text-game-ink-500">·</span>}
          <span
            aria-hidden="true"
            className="inline-block size-2 self-center rounded-[1px]"
            style={{ backgroundColor: source.color }}
          />
          <span className="font-game-ui text-[12px] text-game-ink-300">{source.label}</span>
          <span className="font-game-num text-[12px] font-medium text-game-ink-100 tabular-nums">
            <Figure value={share(sources[source.key], total)} form="percent" />
          </span>
        </span>
      ))}
    </span>
  );
}

/** Shown when the save predates production records */
export function ProductionUnrecorded() {
  return (
    <Eu5InsightEmptyState
      title="This patch's saves don't record production."
      body="Saves from patch 1.3 on record what each country and market made."
    />
  );
}

/* ----------------------------------------------------------------------------
 * Controls and links
 * ------------------------------------------------------------------------- */

/** How output is valued: base prices compare places on output alone. */
export function BasisToggle() {
  const { productionBasis, setProductionBasis } = usePanelNav();
  return (
    <GameSegmented
      value={productionBasis}
      onValueChange={(next) => setProductionBasis(next as ProductionBasis)}
      aria-label="Value at"
    >
      <GameSegmented.Item value="base">Base prices</GameSegmented.Item>
      <GameSegmented.Item value="market">Market prices</GameSegmented.Item>
    </GameSegmented>
  );
}

/** A good that opens who made it, marking where it was opened from */
export function GoodLink({ good, origin }: { good: GoodRef; origin?: GoodOrigin }) {
  const nav = usePanelNav();
  return (
    <button
      type="button"
      data-row-name=""
      onClick={() => nav.pushGood(good, origin)}
      className={cx(
        entityLinkControl,
        "inline-flex max-w-full min-w-0 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left align-middle",
      )}
    >
      <Eu5Icon family="goods" id={good.key} alt="" size="sm" className="shrink-0" />
      <EntityName className="min-w-0 truncate text-[12px] font-medium">{good.name}</EntityName>
    </button>
  );
}

/** Up to three goods as icons, each named on hover */
export function TopGoods({ goods }: { goods: GoodRef[] }) {
  return (
    <span className="inline-flex items-center gap-1 align-middle">
      {goods.map((good) => (
        <span key={good.key} title={good.name} className="inline-flex">
          <Eu5Icon family="goods" id={good.key} alt={good.name} size="sm" />
        </span>
      ))}
    </span>
  );
}

/* ----------------------------------------------------------------------------
 * Cells
 * ------------------------------------------------------------------------- */

/** Units, to a tenth under a thousand */
export function units(value: number) {
  return formatFixed(value, Math.abs(value) >= 1000 ? 0 : 1);
}

/**
 * The decimals of a column of units: one precision down the column, so its
 * figures line up; whole when any reaches a thousand.
 */
export function unitDigits(values: number[]): 0 | 1 {
  return values.some((value) => Math.abs(value) >= 1000) ? 0 : 1;
}

export function FixedCell({ value, digits }: { value: number; digits?: 0 | 1 }) {
  return (
    <Eu5DataTable.NumericCell>
      {digits === undefined ? units(value) : formatFixed(value, digits)}
    </Eu5DataTable.NumericCell>
  );
}

export function PercentCell({ ratio }: { ratio: number }) {
  return <Eu5DataTable.NumericCell>{formatPercent(ratio)}</Eu5DataTable.NumericCell>;
}

/** An output value, in ducats */
export function money(value: number) {
  return `$${formatFixed(value, 0)}`;
}

export function MoneyCell({ value, approx }: { value: number; approx?: boolean }) {
  return (
    <Eu5DataTable.NumericCell>
      {approx ? "\u2248" : ""}
      {money(value)}
    </Eu5DataTable.NumericCell>
  );
}

/** A price after a signed change against a base, as "+2.0%" */
export function signedPercent(ratio: number) {
  const text = formatPercent(Math.abs(ratio));
  return ratio > 0.0005 ? `+${text}` : ratio < -0.0005 ? `\u2212${text}` : "\u00b10%";
}

/**
 * A market price. Its tooltip gives its change against the base price, and,
 * with the market's supply and demand, the balance that moves it.
 */
export function PriceCell({
  price,
  vsBase,
  supply = 0,
  demand = 0,
}: {
  price: number;
  vsBase: number;
  supply?: number;
  demand?: number;
}) {
  const base = price / (1 + vsBase);
  const lines = [
    `Base price $${formatFixed(base, 2)}: this is ${
      Math.abs(vsBase) < 0.0005
        ? "at base"
        : `${formatPercent(Math.abs(vsBase))} ${vsBase > 0 ? "over" : "under"} base`
    }.`,
    ...(demand > 0 ? [`Supply ${units(supply)} · demand ${units(demand)} a month.`] : []),
  ];
  return (
    <Tooltip>
      <Tooltip.Trigger asChild>
        <span tabIndex={0} className="font-game-num text-[12px] whitespace-nowrap tabular-nums">
          ${formatFixed(price, 2)}
        </span>
      </Tooltip.Trigger>
      <Tooltip.Content side="top" className="max-w-72 text-xs">
        {lines.join(" ")}
      </Tooltip.Content>
    </Tooltip>
  );
}

const BALANCED = 0.02;

/** Supply against demand, signed; a market that wants none has all surplus */
export function supplyBalance(supply: number, demand: number) {
  return demand > 0 ? supply / demand - 1 : Infinity;
}

/**
 * A balance, keyed by a mark: a surplus in the cool pole, a shortage in the
 * warm, as on Supply & demand. The poles are too light for text.
 */
export function BalanceCell({ balance }: { balance: number }) {
  if (!Number.isFinite(balance)) {
    return <span className="font-game-ui text-[12px] text-game-ink-500">no demand</span>;
  }
  // Within a few percent of balance is balance: muted, not colored
  const color =
    balance >= BALANCED
      ? divergingPoles.cool
      : balance <= -BALANCED
        ? divergingPoles.warm
        : undefined;
  return (
    <span className="inline-flex items-center justify-end gap-1.5">
      {color && (
        <span
          aria-hidden="true"
          className="size-2 rounded-[1px]"
          style={{ backgroundColor: color }}
        />
      )}
      <Eu5DataTable.NumericCell className={color ? undefined : "text-game-ink-500"}>
        {signedPercent(balance)}
      </Eu5DataTable.NumericCell>
    </span>
  );
}

/** A rank; the count it is among is its tooltip, so ranks compare down a column */
export function RankCell({ rank, tied, of }: { rank: number; tied: number; of: number }) {
  if (rank <= 0) return <span className="text-game-ink-500">—</span>;
  return (
    <Tooltip>
      <Tooltip.Trigger asChild>
        <span
          tabIndex={0}
          className="cursor-help font-game-num text-[12px] whitespace-nowrap text-game-ink-500 tabular-nums"
        >
          {formatRank(rank, tied)}
        </span>
      </Tooltip.Trigger>
      <Tooltip.Content side="top" className="text-xs">
        {formatRank(rank, tied)} of the {formatInt(of)} that made it
      </Tooltip.Content>
    </Tooltip>
  );
}

/* ----------------------------------------------------------------------------
 * A ranked table: the top rows, the marked rows, and the rest summed
 * ------------------------------------------------------------------------- */

function OtherLabel({ label, note }: { label: string; note?: string }) {
  const text = (
    <span
      tabIndex={note ? 0 : undefined}
      className={cx(
        "font-game-ui text-[12px] whitespace-nowrap text-game-ink-500",
        note &&
          "cursor-help underline decoration-game-ink-rule decoration-dotted underline-offset-2",
      )}
    >
      {label}
    </span>
  );
  if (!note) return text;
  return (
    <Tooltip>
      <Tooltip.Trigger asChild>{text}</Tooltip.Trigger>
      <Tooltip.Content side="top" className="text-xs">
        {note}
      </Tooltip.Content>
    </Tooltip>
  );
}

export function TopRowsTable<T extends object>({
  rows,
  columns,
  initialSort,
  getRowId,
  isMarked,
  isPinned,
  getHoverTarget,
  noun,
  labelColumn,
  other,
  otherNote,
}: {
  rows: T[];
  columns: AppColumnDef<T, any>[];
  initialSort: string;
  getRowId: (row: T) => string;
  isMarked?: (row: T) => boolean;
  /** A marked row that stays in view however many others are marked */
  isPinned?: (row: T) => boolean;
  getHoverTarget?: (row: T) => Eu5MapHoverTarget;
  /** The plural noun of a row, as "countries" */
  noun: string;
  /** The column that holds the summary's label */
  labelColumn: string;
  /** Figures of the rows not shown, by column */
  other?: (rest: T[]) => Record<string, ReactNode>;
  /** A note on the rows not shown, on hover of their count, as "41.1% of output" */
  otherNote?: (rest: T[]) => string;
}) {
  const [expanded, setExpanded] = useTableExpanded(noun);
  const collapsible = rows.length > TOP_ROWS;
  // The top rows in the current sort. A marked row below them stays in view,
  // but of more marked rows than the top holds, only the pinned ones do.
  const limit = useMemo<RowLimit<T> | undefined>(() => {
    if (!collapsible || expanded) return undefined;
    const few = isMarked && rows.filter(isMarked).length <= TOP_ROWS;
    return { count: TOP_ROWS, keep: few ? isMarked : isPinned };
  }, [collapsible, expanded, isMarked, isPinned, rows]);

  const summary = collapsible
    ? (table: AppTable<T>) => {
        const sorted = table.getRowModel().rows.map((row) => row.original);
        const shown = new Set(limitRows(sorted, limit, (row) => row).map(getRowId));
        const rest = sorted.filter((row) => !shown.has(getRowId(row)));
        const figures = rest.length > 0 ? other?.(rest) : undefined;
        return (
          <Eu5DataTable.SummaryRow>
            {columns.map((column) => {
              const id = column.id ?? "";
              const secondary = column.meta?.eu5?.secondary;
              if (id === labelColumn) {
                return (
                  <Eu5DataTable.SummaryCell key={id}>
                    <OtherLabel
                      label={
                        rest.length > 0
                          ? `Other · ${formatInt(rest.length)} ${noun}`
                          : `All ${formatInt(rows.length)} ${noun}`
                      }
                      note={rest.length > 0 ? otherNote?.(rest) : undefined}
                    />
                  </Eu5DataTable.SummaryCell>
                );
              }
              const figure = figures?.[id];
              return (
                <Eu5DataTable.SummaryCell
                  key={id}
                  variant={figure ? "num" : undefined}
                  secondary={secondary}
                >
                  {figure ? (
                    <span className="whitespace-nowrap text-game-ink-500">{figure}</span>
                  ) : null}
                </Eu5DataTable.SummaryCell>
              );
            })}
          </Eu5DataTable.SummaryRow>
        );
      }
    : undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <Eu5MapDataTable
        className="w-full"
        columns={columns}
        data={rows}
        initialSorting={[{ id: initialSort, desc: true }]}
        isRowInFilter={isMarked}
        getRowHoverTarget={getHoverTarget}
        tableOptions={{ getRowId }}
        rowLimit={limit}
        summary={summary}
      />
      {collapsible && (
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          className="cursor-pointer self-end border-0 bg-transparent p-0 font-game-ui text-[12px] text-game-ink-300 hover:text-game-ink-100"
        >
          {expanded ? `Show the top ${TOP_ROWS}` : `Show all ${formatInt(rows.length)} ${noun}`}
        </button>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------------------
 * The goods a scope made
 * ------------------------------------------------------------------------- */

type GoodRow = ProductionGoodRow & {
  value: number;
  share: number;
  price: number;
  vsBase: number;
  balance: number;
};

const goodColumns = createColumnHelper<GoodRow>();

/**
 * The goods a country, a market, or a selection made last month, by output
 * value. Each good opens who made it.
 */
export function ProductionGoodsTable({
  goods,
  basis,
  origin,
  ranked,
  worldShare = true,
  localPrice,
  estimate,
}: {
  goods: ProductionGoodRow[];
  basis: ProductionBasis;
  origin?: GoodOrigin;
  /** After each good's share of the world, its rank among the countries or markets that made it */
  ranked?: boolean;
  /** Show each good's share of the world's units; not for the world itself */
  worldShare?: boolean;
  /** Show each good's price against its base price, and its markets' supply and demand: for markets */
  localPrice?: boolean;
  /** The rows' base production is split between countries */
  estimate?: boolean;
}) {
  const rows = useMemo<GoodRow[]>(
    () =>
      goods.map((row) => ({
        ...row,
        value: basis === "base" ? row.baseValue : row.marketValue,
        share: share(row.units, row.worldUnits),
        price: row.units > 0 ? row.marketValue / row.units : 0,
        vsBase: row.baseValue > 0 ? row.marketValue / row.baseValue - 1 : 0,
        balance: supplyBalance(row.supply, row.demand),
      })),
    [goods, basis],
  );
  const total = rows.reduce((acc, row) => acc + row.value, 0);
  const digits = unitDigits(goods.map((row) => row.units));

  const columns = useMemo(
    () => [
      goodColumns.accessor((row) => row.good.name, {
        id: "good",
        sortFn: "name",
        meta: Eu5DataTable.meta({ headerLabel: "Good" }),
        cell: ({ row }) => <GoodLink good={row.original.good} origin={origin} />,
      }),
      goodColumns.accessor("value", {
        id: "value",
        sortFn: "basic",
        meta: Eu5DataTable.meta({
          headerLabel: "Output value",
          variant: "num",
          width: 116,
        }),
        // A country's value at market prices is an estimate
        cell: (info) => (
          <MoneyCell value={info.getValue()} approx={estimate && basis === "market"} />
        ),
      }),
      goodColumns.accessor("units", {
        id: "units",
        sortFn: "basic",
        meta: Eu5DataTable.meta({ headerLabel: "Units", variant: "num", width: 72 }),
        cell: ({ row }) => <FixedCell value={row.original.units} digits={digits} />,
      }),
      ...(localPrice
        ? [
            goodColumns.accessor("price", {
              id: "price",
              sortFn: "basic",
              meta: Eu5DataTable.meta({
                headerLabel: "Price",
                variant: "num",
                width: 80,
              }),
              cell: ({ row }) => (
                <PriceCell
                  price={row.original.price}
                  vsBase={row.original.vsBase}
                  supply={row.original.supply}
                  demand={row.original.demand}
                />
              ),
            }),
            goodColumns.accessor("balance", {
              id: "balance",
              sortFn: "basic",
              meta: Eu5DataTable.meta({
                headerLabel: "Balance",
                variant: "num",
                width: 84,
                term: "supplyBalance",
                exact: () => undefined,
              }),
              cell: ({ row }) => <BalanceCell balance={row.original.balance} />,
            }),
          ]
        : []),
      ...(worldShare
        ? [
            goodColumns.accessor("share", {
              id: "share",
              sortFn: "basic",
              meta: Eu5DataTable.meta({
                headerLabel: "% of world",
                variant: "num",
                // A market's price and balance take its place in the docked inset
                secondary: localPrice,
                exact: formatExactPercent,
                width: 100,
              }),
              // A page's own goods carry their rank, muted after the share
              cell: ({ row }) => (
                <span className="inline-flex items-baseline justify-end gap-1.5 whitespace-nowrap">
                  <PercentCell ratio={row.original.share} />
                  {ranked && (
                    <RankCell
                      rank={row.original.rank}
                      tied={row.original.tied}
                      of={row.original.producerCount}
                    />
                  )}
                </span>
              ),
            }),
          ]
        : []),
    ],
    [origin, ranked, worldShare, localPrice, estimate, basis, digits],
  );

  return (
    <TopRowsTable
      rows={rows}
      columns={columns}
      initialSort="value"
      getRowId={(row) => row.good.key}
      noun="goods"
      labelColumn="good"
      other={(rest) => ({
        value: `${estimate && basis === "market" ? "\u2248" : ""}${money(
          rest.reduce((acc, row) => acc + row.value, 0),
        )}`,
      })}
      otherNote={(rest) =>
        `${formatPercent(
          share(
            rest.reduce((acc, row) => acc + row.value, 0),
            total,
          ),
        )} of output`
      }
    />
  );
}
