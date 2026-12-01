import { useMemo, useState } from "react";
import type { MarketPeopleRow } from "@/wasm/wasm_eu5";
import { createColumnHelper } from "@/lib/tanstack-table";
import { Tooltip } from "@/components/Tooltip";
import { Eu5DataTable, Eu5MapDataTable, GameSelect, SectionTitle } from "../../components";
import { Eu5Flag } from "../../components/flags/Eu5Flag";
import {
  formatCount,
  formatExactCount,
  formatExactPerMillion,
  formatExactShare,
  formatMetric,
  formatPerMillion,
  formatShare,
} from "../../numberFormatting";
import { MarketLink } from "../profiles/EntityLink";
import { POP_TYPE_LABELS } from "./populationConstants";
import { compareOwners, POP_TYPE_INDEXES, typeShare } from "./marketPeople";
import type { MarketColumnMedians, PopTypeIndex } from "./marketPeople";

const BACK_LABEL = "Markets";
const columnHelper = createColumnHelper<MarketPeopleRow>();

function OwnerCell({ owner }: { owner: MarketPeopleRow["owner"] }) {
  if (!owner) return null;
  return (
    <Tooltip>
      <Tooltip.Trigger asChild>
        <span className="inline-flex items-center gap-1.5 align-middle leading-none">
          <Eu5Flag
            flag={owner.flag}
            colorHex={owner.colorHex}
            size="sm"
            className="shrink-0 rounded-[1px] border border-game-rim"
          />
          <span className="font-game-num text-[12px] tracking-[0.06em] text-game-ink-300">
            {owner.tag}
          </span>
        </span>
      </Tooltip.Trigger>
      <Tooltip.Content side="top" className="text-xs">
        {owner.country.name}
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
  rows: MarketPeopleRow[];
  /** Each column's median over all markets */
  medians: MarketColumnMedians;
  /** All markets of the save */
  marketCount: number;
  onHover: (market: number | null) => void;
}) {
  const [popType, setPopType] = useState<PopTypeIndex>(0);

  const columns = useMemo(
    () => [
      columnHelper.accessor((row) => row.market.market.name, {
        id: "market",
        sortFn: "text",
        meta: Eu5DataTable.meta({ headerLabel: "Market", variant: "pin" }),
        cell: ({ row }) => <MarketLink market={row.original.market} backLabel={BACK_LABEL} />,
      }),
      columnHelper.accessor((row) => row.people.total, {
        id: "people",
        sortFn: "basic",
        meta: Eu5DataTable.meta({
          headerLabel: "People",
          variant: "num",
          exact: formatExactCount,
        }),
        cell: (info) => (
          <Eu5DataTable.NumericCell>{formatCount(info.getValue())}</Eu5DataTable.NumericCell>
        ),
      }),
      columnHelper.accessor("marketValue", {
        sortFn: "basic",
        meta: Eu5DataTable.meta({ headerLabel: "Value", variant: "num" }),
        cell: (info) => (
          <Eu5DataTable.NumericCell>{formatMetric(info.getValue())}</Eu5DataTable.NumericCell>
        ),
      }),
      columnHelper.accessor("valuePerMillion", {
        sortFn: "basic",
        meta: Eu5DataTable.meta({
          headerLabel: "Per 1M",
          variant: "num",
          term: "valuePerMillion",
          exact: formatExactPerMillion,
        }),
        cell: (info) => (
          <Eu5DataTable.NumericCell>{formatPerMillion(info.getValue())}</Eu5DataTable.NumericCell>
        ),
      }),
      columnHelper.accessor((row) => typeShare(row.people, popType), {
        id: "share",
        sortFn: "basic",
        meta: Eu5DataTable.meta({
          headerLabel: POP_TYPE_LABELS[popType],
          variant: "num",
          exact: formatExactShare,
        }),
        cell: (info) => (
          <Eu5DataTable.NumericCell>{formatShare(info.getValue())}</Eu5DataTable.NumericCell>
        ),
      }),
      columnHelper.accessor((row) => row.owner?.tag, {
        id: "owner",
        sortFn: (a, b) => compareOwners(a.original, b.original),
        meta: Eu5DataTable.meta({ headerLabel: "Owner" }),
        cell: ({ row }) => <OwnerCell owner={row.original.owner} />,
      }),
    ],
    [popType],
  );

  const summary = (
    <Eu5DataTable.SummaryRow>
      <Eu5DataTable.SummaryCell>
        <Eu5DataTable.SummaryLabel>
          Median, all {formatCount(marketCount)}
        </Eu5DataTable.SummaryLabel>
      </Eu5DataTable.SummaryCell>
      <Eu5DataTable.SummaryCell variant="num">
        {formatCount(medians.people)}
      </Eu5DataTable.SummaryCell>
      <Eu5DataTable.SummaryCell variant="num">
        {formatMetric(medians.marketValue)}
      </Eu5DataTable.SummaryCell>
      <Eu5DataTable.SummaryCell variant="num">
        {formatPerMillion(medians.valuePerMillion)}
      </Eu5DataTable.SummaryCell>
      <Eu5DataTable.SummaryCell variant="num">
        {formatShare(medians.shares[popType] ?? 0)}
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
      <Eu5MapDataTable
        className="w-full"
        columns={columns}
        data={rows}
        getRowHoverTarget={(row) => ({ kind: "market", marketId: row.market.market.key })}
        onRowHoverChange={(row) => onHover(row?.market.market.key ?? null)}
        initialSorting={[{ id: "people", desc: true }]}
        summary={summary}
        pagination
      />
    </section>
  );
}
