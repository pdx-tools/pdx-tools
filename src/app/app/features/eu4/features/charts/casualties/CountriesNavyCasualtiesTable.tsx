import { useEffect, useState } from "react";
import { useCountryCasualtyData } from "./hooks";
import type { TableLosses } from "./hooks";
import { CountriesNavyCasualtiesWarTable } from "./CountriesNavyCasualtiesWarTable";
import { Flag } from "@/features/eu4/components/avatars";
import { useVisualizationDispatch } from "@/components/viz";
import { formatInt } from "@/lib/format";
import { createCsv } from "@/lib/csv";
import { Alert } from "@/components/Alert";
import { createColumnHelper } from "@/lib/tanstack-table";
import { SheetExpansion } from "../../../components/SheetExpansion";
import { Table } from "@/components/Table";
import { DataTable } from "@/components/DataTable";

const unitTypes = [
  ["Heavy", "heavyShip"],
  ["Light", "lightShip"],
  ["Galley", "galleyShip"],
  ["Trnsprt", "transportShip"],
  ["Total", "navyTotal"],
] as const;

const columnHelper = createColumnHelper<TableLosses>();
const columns = [
  columnHelper.accessor("name", {
    sortFn: "text",
    header: ({ column }) => <Table.ColumnHeader column={column} title="Country" />,
    cell: ({ row }) => <Flag tag={row.original.tag} name={row.original.name} />,
  }),

  columnHelper.group({
    header: "Battle Losses",
    columns: unitTypes.map(([title, type]) =>
      columnHelper.accessor(`${type}Battle`, {
        sortFn: "basic",
        header: ({ column }) => <Table.ColumnHeader column={column} title={title} />,
        meta: { className: "text-right" },
        cell: (info) => formatInt(info.getValue()),
      }),
    ),
  }),

  columnHelper.group({
    header: "Attrition Losses",
    columns: unitTypes.map(([title, type]) =>
      columnHelper.accessor(`${type}Attrition`, {
        sortFn: "basic",
        header: ({ column }) => <Table.ColumnHeader column={column} title={title} />,
        meta: { className: "text-right" },
        cell: (info) => formatInt(info.getValue()),
      }),
    ),
  }),

  columnHelper.group({
    header: "Losses from Captured Ships",
    columns: unitTypes.map(([title, type]) =>
      columnHelper.accessor(`${type}Capture`, {
        sortFn: "basic",
        header: ({ column }) => <Table.ColumnHeader column={column} title={title} />,
        meta: { className: "text-right" },
        cell: (info) => formatInt(info.getValue()),
      }),
    ),
  }),

  columnHelper.accessor((x) => (x.navyTotalAttrition / x.navyTotal) * 100, {
    id: "attrition",
    sortFn: "basic",
    header: ({ column }) => <Table.ColumnHeader column={column} title="% from Attrition" />,
    meta: { className: "text-right" },
    cell: (info) => (isNaN(info.getValue()) ? "0%" : formatInt(info.getValue()) + "%"),
  }),

  columnHelper.accessor("navyTotal", {
    sortFn: "basic",
    header: ({ column }) => <Table.ColumnHeader column={column} title="Total Losses" />,
    meta: { className: "text-right" },
    cell: (info) => formatInt(info.getValue()),
  }),
];

export const CountriesNavyCasualtiesTable = () => {
  const casualties = useCountryCasualtyData();
  const visualizationDispatch = useVisualizationDispatch();
  const [selected, setSelected] = useState<TableLosses | null>(null);

  useEffect(() => {
    visualizationDispatch({
      type: "update-csv-data",
      getCsvData: async () => {
        const keys: (keyof TableLosses)[] = [
          "tag",
          "name",
          ...unitTypes.map(([, type]) => `${type}Battle` as keyof TableLosses),
          ...unitTypes.map(([, type]) => `${type}Attrition` as keyof TableLosses),
          ...unitTypes.map(([, type]) => `${type}Capture` as keyof TableLosses),
          "navyTotal",
        ];
        return createCsv(casualties.data, keys);
      },
    });
  }, [casualties.data, visualizationDispatch]);

  return (
    <>
      <Alert.Error msg={casualties.error} />
      <DataTable
        columns={columns}
        data={casualties.data}
        pagination={true}
        initialSorting={[{ id: "navyTotal", desc: true }]}
        onRow={{ press: setSelected }}
      />
      <SheetExpansion
        title={selected?.name}
        open={selected !== null}
        onOpenChange={(open) => !open && setSelected(null)}
      >
        {selected && <CountriesNavyCasualtiesWarTable record={selected} />}
      </SheetExpansion>
    </>
  );
};
