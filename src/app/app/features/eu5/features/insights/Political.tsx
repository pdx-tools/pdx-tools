import { useMemo } from "react";
import { cx } from "class-variance-authority";
import { sectionLabel } from "@/components/game/SectionTitle";
import { createColumnHelper } from "@/lib/tanstack-table";
import type { PoliticalWorldRow } from "@/wasm/wasm_eu5";
import { formatInt } from "@/lib/format";
import { formatCount, formatExact, formatExactCount, formatFixed } from "../../numberFormatting";
import { useEu5SelectionTrigger } from "../profiles/useEu5Trigger";
import { usePanelNav } from "../profiles/PanelNavContext";
import { useEu5Engine } from "../../store";
import { CountryLink } from "../profiles/EntityLink";
import { Eu5DataTable, Eu5MapDataTable } from "../../components";
import {
  Eu5InsightEmptyState,
  Eu5InsightErrorState,
  Eu5InsightLoadingState,
} from "../Eu5InsightState";

const columnHelper = createColumnHelper<PoliticalWorldRow>();

export function PoliticalInsight() {
  const query = useEu5SelectionTrigger((engine) => engine.queries.getPoliticalWorldScoreboard());
  const rows = query.data?.rows ?? [];

  if (query.error) {
    return <Eu5InsightErrorState error={query.error} className="m-4" />;
  }

  if (query.loading && !query.data) {
    return <Eu5InsightLoadingState className="m-4" />;
  }

  if (rows.length === 0) {
    return <Eu5InsightEmptyState title="No great powers in this selection." className="m-4" />;
  }

  return <PoliticalWorldScoreboard rows={rows} />;
}

function PoliticalWorldScoreboard({ rows }: { rows: PoliticalWorldRow[] }) {
  const nav = usePanelNav();
  const engine = useEu5Engine();

  const topProfile = nav.top?.kind === "profile" ? nav.top.profile : null;
  const activeProfileIdx = topProfile?.kind === "country" ? topProfile.country.key : null;

  const columns = useMemo(
    () => [
      columnHelper.accessor("ordinalRank", {
        id: "rank",
        header: "",
        enableSorting: false,
        meta: Eu5DataTable.meta({ variant: "num", width: 36 }),
        cell: ({ getValue }) => (
          <span className="font-game-num text-[12px] text-game-ink-500">
            #{formatInt(getValue())}
          </span>
        ),
      }),
      columnHelper.display({
        id: "country",
        header: "Country",
        enableSorting: false,
        cell: ({ row }) => <CountryLink country={row.original.country} size="md" aligned />,
      }),
      columnHelper.accessor("totalStateEfficacy", {
        id: "effDev",
        header: () => "Eff. Dev",
        meta: Eu5DataTable.meta({
          variant: "num",
          width: 96,
          headerLabel: "Effective Development",
          term: "effectiveDevelopment",
        }),
        cell: ({ getValue }) => (
          <Eu5DataTable.NumericCell>{formatFixed(getValue(), 1)}</Eu5DataTable.NumericCell>
        ),
      }),
      columnHelper.accessor("activeStateCapacity", {
        id: "activeCap",
        header: () => "Active Cap",
        meta: Eu5DataTable.meta({
          variant: "num",
          width: 108,
          secondary: true,
          headerLabel: "Active State Capacity",
          term: "activeStateCapacity",
          // The cell is in millions, so a small value reads 0.0.
          exact: formatExact,
        }),
        cell: ({ getValue }) => (
          <Eu5DataTable.NumericCell>
            {formatFixed(getValue() / 1_000_000, 1)}
          </Eu5DataTable.NumericCell>
        ),
      }),
      columnHelper.accessor("totalPopulation", {
        id: "pop",
        header: () => "Pop",
        // Compact, so the table fits the inset; the exact count is behind it.
        meta: Eu5DataTable.meta({
          variant: "num",
          width: 64,
          headerLabel: "Population",
          exact: formatExactCount,
        }),
        cell: ({ getValue }) => (
          <Eu5DataTable.NumericCell>{formatCount(getValue())}</Eu5DataTable.NumericCell>
        ),
      }),
      columnHelper.accessor("taxTradeIncome", {
        id: "income",
        header: "Income",
        meta: Eu5DataTable.meta({
          variant: "num",
          width: 80,
          secondary: true,
          headerLabel: "Income",
        }),
        cell: ({ getValue }) => (
          <Eu5DataTable.NumericCell>{formatFixed(getValue(), 1)}</Eu5DataTable.NumericCell>
        ),
      }),
      columnHelper.display({
        id: "remove",
        header: "",
        enableSorting: false,
        meta: Eu5DataTable.meta({ variant: "end", width: 28 }),
        cell: ({ row }) => (
          <Eu5DataTable.Affordance
            kind="remove"
            label={`Remove ${row.original.country.country.name} from selection`}
            onClick={() =>
              void engine.commands.changeSelection("remove", "countries", [
                row.original.country.country.key,
              ])
            }
          />
        ),
      }),
    ],
    [engine],
  );

  const rowSeparator = useMemo(
    () => (row: PoliticalWorldRow, idx: number, ctx: { sorted: boolean }) => {
      if (ctx.sorted) return null;
      if (idx === 0) return null;
      const prevRow = rows[idx - 1];
      if (prevRow && prevRow.ordinalRank <= 10 && row.ordinalRank > 10) {
        return (
          <div className={cx("flex items-center gap-3 px-3 py-0.5", sectionLabel)}>
            <span className="h-px flex-1 bg-game-line" />
            <span>Players outside top 10</span>
            <span className="h-px flex-1 bg-game-line" />
          </div>
        );
      }
      return null;
    },
    [rows],
  );

  return (
    <div className="flex flex-col gap-4 p-4">
      <Eu5MapDataTable
        columns={columns}
        data={rows}
        isRowInFilter={(row) => row.country.country.key === activeProfileIdx}
        rowSeparator={rowSeparator}
        getRowHoverTarget={(row) => ({ kind: "country", countryIdx: row.country.country.key })}
      />
    </div>
  );
}
