import { useCallback, useEffect, useState } from "react";
import { BattleView } from "./BattleView";
import { WarSideLeader, warYears } from "./WarSideLeader";
import { formatInt } from "@/lib/format";
import { createCsv } from "@/lib/csv";
import { useVisualizationDispatch } from "@/components/viz";
import { useEu4Worker } from "@/features/eu4/worker";
import { useTagFilter } from "../../store";
import type { War, WarSide } from "../../worker/module";
import { Alert } from "@/components/Alert";
import { createColumnHelper } from "@/lib/tanstack-table";
import { SheetExpansion } from "../../components/SheetExpansion";
import { Table } from "@/components/Table";
import { DataTable } from "@/components/DataTable";

interface WarTableData extends War {
  key: number;
  attackers: WarSide;
  defenders: WarSide;
}

const columnHelper = createColumnHelper<WarTableData>();
const columns = [
  columnHelper.accessor("name", {
    sortFn: "text",
    meta: { className: "min-w-[180px]" },
    header: ({ column }) => <Table.ColumnHeader column={column} title="Name" />,
  }),

  columnHelper.accessor("start_date", {
    sortFn: "alphanumeric",
    header: ({ column }) => <Table.ColumnHeader column={column} title="Years" />,
    meta: { className: "no-break" },
    cell: ({ row }) => warYears(row.original.start_date, row.original.end_date),
  }),

  columnHelper.accessor("attackers.original.name", {
    sortFn: "text",
    header: ({ column }) => <Table.ColumnHeader column={column} title="Attackers" />,
    cell: ({ row }) => <WarSideLeader side={row.original.attackers} />,
  }),

  columnHelper.accessor("defenders.original.name", {
    sortFn: "text",
    header: ({ column }) => <Table.ColumnHeader column={column} title="Defenders" />,
    cell: ({ row }) => <WarSideLeader side={row.original.defenders} />,
  }),

  columnHelper.accessor("battles", {
    sortFn: "basic",
    header: ({ column }) => <Table.ColumnHeader column={column} title="Battles" />,
    meta: { className: "text-right" },
    cell: (info) => formatInt(info.getValue()),
  }),

  columnHelper.accessor("landLosses", {
    sortFn: "basic",
    header: ({ column }) => <Table.ColumnHeader column={column} title="Land losses" />,
    meta: { className: "text-right" },
    cell: (info) => formatInt(info.getValue()),
  }),
];

export const WarTable = () => {
  const filter = useTagFilter();
  const visualizationDispatch = useVisualizationDispatch();
  const [selected, setSelected] = useState<WarTableData | null>(null);

  const { data = [], error } = useEu4Worker(
    useCallback(
      async (worker) => {
        const data = await worker.eu4GetWars(filter);
        return data.map((x, i) => ({
          ...x,
          key: i,
        }));
      },
      [filter],
    ),
  );

  useEffect(() => {
    visualizationDispatch({
      type: "update-csv-data",
      getCsvData: async () => {
        const dataCsv = data.map((x) => ({
          ...x,
          attacker_main: x.attackers.original.tag,
          attacker_main_name: x.attackers.original.name,
          attacker_members: `"{${x.attackers.members.map((y) => y.country.tag).join(",")}}"`,
          attacker_battle_losses: x.attackers.losses.landTotalBattle,
          attacker_attrition_losses: x.attackers.losses.landTotalAttrition,
          attacker_ships_lost: x.attackers.losses.navyTotal,
          defender_main: x.defenders.original.tag,
          defender_main_name: x.defenders.original.name,
          defender_members: `"{${x.defenders.members.map((y) => y.country.tag).join(",")}}"`,
          defender_battle_losses: x.defenders.losses.landTotalBattle,
          defender_attrition_losses: x.defenders.losses.landTotalAttrition,
          defender_ships_lost: x.defenders.losses.navyTotal,
        }));

        return createCsv(dataCsv, [
          "name",
          "start_date",
          "end_date",
          "days",
          "attacker_main",
          "attacker_main_name",
          "attacker_members",
          "attacker_battle_losses",
          "attacker_attrition_losses",
          "attacker_ships_lost",
          "defender_main",
          "defender_main_name",
          "defender_members",
          "defender_battle_losses",
          "defender_attrition_losses",
          "defender_ships_lost",
          "battles",
        ]);
      },
    });
  }, [data, visualizationDispatch]);

  return (
    <>
      <Alert.Error msg={error} />
      <DataTable
        columns={columns}
        data={data}
        pagination={true}
        initialSorting={[{ id: "landLosses", desc: true }]}
        onRow={{ press: setSelected }}
      />
      <SheetExpansion
        title={selected?.name}
        open={selected !== null}
        onOpenChange={(open) => !open && setSelected(null)}
      >
        {selected && <BattleView warName={selected.name} />}
      </SheetExpansion>
    </>
  );
};
