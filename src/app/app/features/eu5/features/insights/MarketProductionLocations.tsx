import { useMemo } from "react";
import { createColumnHelper } from "@/lib/tanstack-table";
import { Eu5DataTable, Eu5MapDataTable } from "../../components";
import type { MarketProductionLocationSummary } from "@/wasm/wasm_eu5";
import { formatExactPercent, formatFixed, formatPercent } from "../../numberFormatting";
import { LocationLink } from "../profiles/LocationLink";
import { CountryLink } from "../profiles/EntityLink";
import { GoodName } from "../../components/GoodName";

const BACK_LABEL = "Markets";
const columnHelper = createColumnHelper<MarketProductionLocationSummary>();

export function MarketProductionLocations({
  locations,
}: {
  locations: MarketProductionLocationSummary[];
}) {
  const columns = useMemo(
    () => [
      columnHelper.accessor("location", {
        id: "location",
        sortFn: (a, b) => a.original.location.name.localeCompare(b.original.location.name),
        meta: Eu5DataTable.meta({ headerLabel: "Location", variant: "pin" }),
        cell: ({ row }) => {
          const loc = row.original;
          return <LocationLink location={loc.location} backLabel={BACK_LABEL} />;
        },
      }),
      columnHelper.accessor("rawMaterial", {
        id: "rawMaterial",
        sortFn: (a, b) =>
          (a.original.rawMaterial?.name ?? "").localeCompare(b.original.rawMaterial?.name ?? ""),
        meta: Eu5DataTable.meta({ headerLabel: "Good" }),
        cell: (info) => {
          const good = info.getValue();
          return good ? <GoodName good={good} /> : "—";
        },
      }),
      columnHelper.accessor("rgoLevel", {
        sortFn: "basic",
        meta: Eu5DataTable.meta({ headerLabel: "RGO", variant: "num" }),
        cell: (info) => (
          <Eu5DataTable.NumericCell>{formatFixed(info.getValue(), 1)}</Eu5DataTable.NumericCell>
        ),
      }),
      columnHelper.accessor("marketAccess", {
        sortFn: "basic",
        meta: Eu5DataTable.meta({
          headerLabel: "Access",
          variant: "num",
          exact: formatExactPercent,
        }),
        cell: (info) => (
          <Eu5DataTable.NumericCell>{formatPercent(info.getValue())}</Eu5DataTable.NumericCell>
        ),
      }),
      columnHelper.accessor("owner", {
        id: "owner",
        sortFn: (a, b) =>
          a.original.owner.country.name.localeCompare(b.original.owner.country.name),
        meta: Eu5DataTable.meta({ headerLabel: "Owner" }),
        cell: ({ row }) => (
          <CountryLink country={row.original.owner} aligned backLabel={BACK_LABEL} />
        ),
      }),
      columnHelper.accessor("development", {
        sortFn: "basic",
        meta: Eu5DataTable.meta({ headerLabel: "Dev", variant: "num" }),
        cell: (info) => (
          <Eu5DataTable.NumericCell>{formatFixed(info.getValue(), 1)}</Eu5DataTable.NumericCell>
        ),
      }),
      columnHelper.accessor("population", {
        sortFn: "basic",
        meta: Eu5DataTable.meta({ headerLabel: "Pop", variant: "num" }),
        cell: (info) => (
          <Eu5DataTable.NumericCell>{formatFixed(info.getValue(), 0)}</Eu5DataTable.NumericCell>
        ),
      }),
    ],
    [],
  );

  return (
    <Eu5MapDataTable
      className="w-full"
      columns={columns}
      data={locations}
      getRowHoverTarget={(row) => ({ kind: "location", locationIdx: row.location.key })}
      initialSorting={[{ id: "rgoLevel", desc: true }]}
      pagination
    />
  );
}
