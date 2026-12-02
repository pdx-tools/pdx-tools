import { useMemo, useState } from "react";
import type { MarketPeopleRow, Rank } from "@/wasm/wasm_eu5";
import { createColumnHelper } from "@/lib/tanstack-table";
import type { AppSortFn } from "@/lib/tanstack-table";
import { Tooltip } from "@/components/Tooltip";
import { cx } from "class-variance-authority";
import { focusRing } from "@/components/game/focusRing";
import { Eu5DataTable, GameSelect, SectionTitle } from "../../components";
import { Eu5Flag } from "../../components/flags/Eu5Flag";
import {
  formatCount,
  formatExactCount,
  formatExactPerMillion,
  formatExactShare,
  formatMetric,
  formatPerMillion,
  formatRank,
  formatShare,
} from "../../numberFormatting";
import { MarketLink } from "../profiles/EntityLink";
import type { MarketHoverSetter } from "./marketHover";
import { Figure } from "../../components/Figure";
import { EntityName } from "../../components/EntityName";
import { POP_TYPE_LABELS } from "./populationConstants";
import { compareNames, POP_TYPE_INDEXES, shortMarketName, typeShare } from "./marketPeople";
import type { MarketColumnMedians, PopTypeIndex } from "./marketPeople";

const BACK_LABEL = "Markets";
/** A market with the share of the picked pop type. New rows for each pick, because the table keeps the values of a row. */
type ListRow = MarketPeopleRow & { share: number };

const columnHelper = createColumnHelper<ListRow>();

const byName: AppSortFn<ListRow> = (a, b, id) =>
  compareNames(a.getValue(id) as string, b.getValue(id) as string);

function OwnerCell({ owner }: { owner: MarketPeopleRow["owner"] }) {
  if (!owner) return null;
  return (
    <Tooltip>
      <Tooltip.Trigger asChild>
        <span
          tabIndex={0}
          aria-label={`Owner: ${owner.country.name}`}
          className={cx(
            "inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-[1px] align-middle leading-none",
            focusRing,
          )}
        >
          <Eu5Flag
            flag={owner.flag}
            colorHex={owner.colorHex}
            size="sm"
            className="shrink-0 rounded-[1px] border border-game-rim"
          />
          <span className="max-w-32 truncate text-[12px] text-game-ink-300">
            {owner.country.name}
          </span>
        </span>
      </Tooltip.Trigger>
      <Tooltip.Content side="top" className="text-xs">
        {owner.country.name}
      </Tooltip.Content>
    </Tooltip>
  );
}

/** A market's rank among all markets, before a figure */
function RankNote({ rank, marketCount }: { rank: Rank; marketCount: number }) {
  return (
    <Tooltip>
      <Tooltip.Trigger asChild>
        <span
          tabIndex={0}
          aria-label={`Rank ${formatRank(rank.rank, rank.tied)} among all ${formatCount(marketCount)} markets`}
          className={cx("mr-1.5 rounded-[1px] text-game-ink-500", focusRing)}
        >
          {formatRank(rank.rank, rank.tied)}
        </span>
      </Tooltip.Trigger>
      <Tooltip.Content side="top" className="text-xs">
        Rank among all {formatCount(marketCount)} markets
      </Tooltip.Content>
    </Tooltip>
  );
}

/**
 * One row per market: people, value, value per 1M people, the share of one pop
 * type, and the owner. A pop type picker at the head picks the share column.
 */
export function MarketPeopleTable({
  title,
  rows,
  medians,
  marketCount,
  onHover,
}: {
  title: string;
  /** All markets, or the ones in a selection or a zoom, which show their ranks */
  rows: MarketPeopleRow[];
  /** Each column's median over all markets */
  medians: MarketColumnMedians;
  /** All markets of the save */
  marketCount: number;
  onHover: MarketHoverSetter;
}) {
  const [popType, setPopType] = useState<PopTypeIndex>(0);
  const ranked = rows.length < marketCount;
  const data = useMemo(
    () => rows.map((row): ListRow => ({ ...row, share: typeShare(row.people, popType) })),
    [rows, popType],
  );

  const columns = useMemo(() => {
    // Rows that are not all markets lead the sorted column with each one's rank among all.
    const numeric = (
      id: string,
      headerLabel: string,
      value: (row: ListRow) => number,
      text: (value: number) => string,
      rank: (row: ListRow) => Rank,
      meta: { exact?: (value: number) => string | undefined; term?: "valuePerMillion" },
    ) =>
      columnHelper.accessor(value, {
        id,
        sortFn: "basic",
        meta: Eu5DataTable.meta({ headerLabel, variant: "num", ...meta }),
        cell: (info) => (
          <Eu5DataTable.NumericCell>
            {ranked && info.column.getIsSorted() !== false && (
              <RankNote rank={rank(info.row.original)} marketCount={marketCount} />
            )}
            {text(info.getValue())}
          </Eu5DataTable.NumericCell>
        ),
      });

    return [
      // The column says Market, so each name leaves it out, and sorts as it reads.
      columnHelper.accessor((row) => shortMarketName(row.market.market.name), {
        id: "market",
        sortFn: byName,
        meta: Eu5DataTable.meta({ headerLabel: "Market", variant: "pin" }),
        cell: (info) => (
          <MarketLink market={info.row.original.market} backLabel={BACK_LABEL}>
            <EntityName className="min-w-0 overflow-hidden text-[12px] font-medium text-ellipsis whitespace-nowrap">
              {info.getValue()}
            </EntityName>
          </MarketLink>
        ),
      }),
      numeric(
        "people",
        "People",
        (row) => row.people.total,
        formatCount,
        (row) => row.ranks.people,
        { exact: formatExactCount },
      ),
      numeric(
        "marketValue",
        "Value",
        (row) => row.marketValue,
        formatMetric,
        (row) => row.ranks.marketValue,
        {},
      ),
      numeric(
        "valuePerMillion",
        "Per 1M",
        (row) => row.valuePerMillion,
        formatPerMillion,
        (row) => row.ranks.valuePerMillion,
        { exact: formatExactPerMillion, term: "valuePerMillion" },
      ),
      numeric(
        "share",
        POP_TYPE_LABELS[popType],
        (row) => row.share,
        formatShare,
        (row) => row.ranks.typeShares[popType]!,
        { exact: formatExactShare },
      ),
      // Sorted by name, each owner's markets sit together, and a market with no owner goes last.
      columnHelper.accessor((row) => row.owner?.country.name, {
        id: "owner",
        sortFn: byName,
        sortUndefined: "last",
        meta: Eu5DataTable.meta({ headerLabel: "Owner" }),
        cell: ({ row }) => <OwnerCell owner={row.original.owner} />,
      }),
    ];
  }, [popType, ranked, marketCount]);

  const summary = (
    <Eu5DataTable.SummaryRow>
      <Eu5DataTable.SummaryCell>
        <Eu5DataTable.SummaryLabel>
          Median, all {formatCount(marketCount)}
        </Eu5DataTable.SummaryLabel>
      </Eu5DataTable.SummaryCell>
      <Eu5DataTable.SummaryCell variant="num">
        <Figure value={medians.people} form="count" />
      </Eu5DataTable.SummaryCell>
      <Eu5DataTable.SummaryCell variant="num">
        <Figure value={medians.marketValue} />
      </Eu5DataTable.SummaryCell>
      <Eu5DataTable.SummaryCell variant="num">
        <Figure value={medians.valuePerMillion} form="perMillion" />
      </Eu5DataTable.SummaryCell>
      <Eu5DataTable.SummaryCell variant="num">
        <Figure value={medians.shares[popType]} form="share" />
      </Eu5DataTable.SummaryCell>
      <Eu5DataTable.SummaryCell />
    </Eu5DataTable.SummaryRow>
  );

  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-3">
        <SectionTitle className="mb-0">{title}</SectionTitle>
        <label className="flex items-center gap-2">
          <span className="font-game-num text-game-label font-medium whitespace-nowrap text-game-ink-500 uppercase">
            Pop type
          </span>
          <GameSelect
            value={String(popType)}
            onValueChange={(value) => setPopType(Number(value) as PopTypeIndex)}
          >
            <GameSelect.Trigger className="w-28" aria-label="Pop type">
              <GameSelect.Value />
            </GameSelect.Trigger>
            <GameSelect.Content>
              {POP_TYPE_INDEXES.map((i) => (
                <GameSelect.Item key={i} value={String(i)}>
                  {POP_TYPE_LABELS[i]}
                </GameSelect.Item>
              ))}
            </GameSelect.Content>
          </GameSelect>
        </label>
      </div>
      <Eu5DataTable
        className="w-full"
        columns={columns}
        data={data}
        onRowHoverChange={(row) => onHover(row?.market.market.key ?? null)}
        tableOptions={{ getRowId: (row) => String(row.market.market.key) }}
        initialSorting={[{ id: "people", desc: true }]}
        summary={summary}
        pagination
      />
    </section>
  );
}
