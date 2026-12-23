import { useMemo } from "react";
import { cx } from "class-variance-authority";
import { createColumnHelper } from "@/lib/tanstack-table";
import {
  formatExact,
  formatExactPercent,
  formatFixed,
  formatPercent,
} from "../../../numberFormatting";
import type {
  CountryMetrics,
  CountryRef,
  DiplomacySection,
  DiplomacySubjectType,
  SubjectRef,
} from "@/wasm/wasm_eu5";
import { usePanelNav } from "../PanelNavContext";
import { CountryLink } from "../EntityLink";
import { Eu5DataTable, Eu5MapDataTable, SectionTitle } from "../../../components";
import type { Eu5MapHoverTarget } from "../../../useEu5MapHoverTarget";
import type { AppRow } from "@/lib/tanstack-table";

const PLURAL: Partial<Record<DiplomacySubjectType, string>> = {
  Tributary: "Tributaries",
  March: "Marches",
  "Hanseatic Member": "Hanseatic Members",
  "Maha Samanta": "Maha Samantas",
  "Imperial Free City": "Imperial Free Cities",
};

function pluralize(type: DiplomacySubjectType, count: number): string {
  const base = count > 1 ? (PLURAL[type] ?? `${type}s`) : type;
  return count > 1 ? `${base} (${count})` : base;
}

type DiplomacyRow = {
  id: string;
  entity: CountryRef;
  metrics: CountryMetrics;
  libertyDesire?: number;
  subjectLabel?: string;
  group: string;
  isActive: boolean;
};

const columnHelper = createColumnHelper<DiplomacyRow>();

function NameCell({ row, backLabel }: { row: AppRow<DiplomacyRow>; backLabel?: string }) {
  const { entity, subjectLabel, isActive } = row.original;

  return (
    <span className="flex w-full min-w-0 items-center gap-1">
      {subjectLabel && (
        <span className="shrink-0 text-[12px] text-game-ink-500">{subjectLabel}</span>
      )}
      {isActive ? (
        <CountryLink country={entity} aligned static />
      ) : (
        <CountryLink country={entity} aligned backLabel={backLabel} />
      )}
    </span>
  );
}

function LibertyCell({ row }: { row: AppRow<DiplomacyRow> }) {
  const { libertyDesire } = row.original;
  if (libertyDesire == null) return null;
  return (
    <span
      className={cx("font-game-num tabular-nums", libertyDesire > 50 ? "text-game-err" : undefined)}
    >
      {formatPercent(libertyDesire / 100)}
    </span>
  );
}

const buildColumns = (backLabel?: string) => [
  columnHelper.accessor((row) => row.metrics.greatPowerRank, {
    id: "gpRank",
    sortFn: "basic",
    meta: Eu5DataTable.meta({ headerLabel: "GP", variant: "num", width: 36 }),
    cell: (info) => {
      const rank = info.getValue();
      return rank > 0 ? (
        <Eu5DataTable.NumericCell className="text-[12px] text-game-ink-500">
          #{rank}
        </Eu5DataTable.NumericCell>
      ) : null;
    },
  }),
  columnHelper.accessor((row) => row.entity.country.name, {
    id: "name",
    sortFn: "text",
    meta: Eu5DataTable.meta({ headerLabel: "Country", variant: "pin" }),
    cell: ({ row }) => <NameCell row={row} backLabel={backLabel} />,
  }),
  columnHelper.accessor((row) => row.metrics.totalStateEfficacy, {
    id: "effDev",
    sortFn: "basic",
    meta: Eu5DataTable.meta({
      headerLabel: "Eff. Dev",
      variant: "num",
      term: "effectiveDevelopment",
    }),
    cell: (info) => (
      <Eu5DataTable.NumericCell>{formatFixed(info.getValue(), 1)}</Eu5DataTable.NumericCell>
    ),
  }),
  columnHelper.accessor((row) => row.metrics.activeStateCapacity, {
    id: "activeCap",
    sortFn: "basic",
    // The cell is in millions, so a small value reads 0.0.
    meta: Eu5DataTable.meta({ headerLabel: "Active Cap", variant: "num", exact: formatExact }),
    cell: (info) => (
      <Eu5DataTable.NumericCell>
        {formatFixed(info.getValue() / 1_000_000, 1)}
      </Eu5DataTable.NumericCell>
    ),
  }),
  columnHelper.accessor((row) => row.metrics.totalPopulation, {
    id: "pop",
    sortFn: "basic",
    meta: Eu5DataTable.meta({ headerLabel: "Pop", variant: "num" }),
    cell: (info) => (
      <Eu5DataTable.NumericCell>{formatFixed(info.getValue(), 0)}</Eu5DataTable.NumericCell>
    ),
  }),
  columnHelper.accessor((row) => row.metrics.taxTradeIncome, {
    id: "income",
    sortFn: "basic",
    meta: Eu5DataTable.meta({ headerLabel: "Income", variant: "num" }),
    cell: (info) => (
      <Eu5DataTable.NumericCell>{formatFixed(info.getValue(), 1)}</Eu5DataTable.NumericCell>
    ),
  }),
  columnHelper.accessor((row) => row.libertyDesire ?? -1, {
    id: "liberty",
    sortFn: "basic",
    meta: Eu5DataTable.meta({
      headerLabel: "Liberty",
      variant: "num",
      // A country with no overlord has -1 here, and its cell is empty.
      exact: (value) => (value < 0 ? undefined : formatExactPercent(value / 100)),
    }),
    cell: ({ row }) => <LibertyCell row={row} />,
  }),
];

function getRowHoverTarget(row: DiplomacyRow): Eu5MapHoverTarget {
  return { kind: "country", countryIdx: row.entity.country.key };
}

export function DiplomacyTabContent({
  data,
  backLabel,
}: {
  data: DiplomacySection;
  backLabel?: string;
}) {
  const nav = usePanelNav();
  const columns = useMemo(() => buildColumns(backLabel), [backLabel]);
  const topProfile =
    nav.top?.kind === "profile" || nav.top?.kind === "focus" ? nav.top.profile : null;
  const activeProfileIdx = topProfile?.kind === "country" ? topProfile.country.key : null;

  const rows = useMemo<DiplomacyRow[]>(() => {
    const result: DiplomacyRow[] = [];

    if (data.overlord && data.overlordMetrics) {
      result.push({
        id: `overlord-${data.overlord.country.key}`,
        entity: data.overlord,
        metrics: data.overlordMetrics,
        subjectLabel: data.overlordSubjectType ? `${data.overlordSubjectType} of` : undefined,
        group: "Overlord",
        isActive: data.overlord.country.key === activeProfileIdx,
      });
    }

    const grouped = new Map<DiplomacySubjectType, SubjectRef[]>();
    for (const s of data.subjects) {
      const group = grouped.get(s.subjectType) ?? [];
      group.push(s);
      grouped.set(s.subjectType, group);
    }

    for (const [type, subjects] of grouped.entries()) {
      const groupLabel = pluralize(type, subjects.length);
      for (const s of subjects) {
        result.push({
          id: `subject-${s.entity.country.key}`,
          entity: s.entity,
          metrics: s.metrics,
          libertyDesire: s.libertyDesire,
          group: groupLabel,
          isActive: s.entity.country.key === activeProfileIdx,
        });
      }
    }

    return result;
  }, [data, activeProfileIdx]);

  if (rows.length === 0) {
    return <p className="px-3 py-2 text-sm text-game-ink-500">No diplomatic relations.</p>;
  }

  return (
    <Eu5MapDataTable
      columns={columns}
      data={rows}
      getRowHoverTarget={getRowHoverTarget}
      isRowInFilter={(row) => row.isActive}
      tableOptions={{ getRowId: (row) => row.id, enableSorting: false }}
      rowSeparator={(row, index) => {
        const prev = index > 0 ? rows[index - 1] : null;
        if (prev?.group === row.group) return null;
        return <SectionTitle className="mb-0 px-3 pt-3 pb-1">{row.group}</SectionTitle>;
      }}
    />
  );
}
