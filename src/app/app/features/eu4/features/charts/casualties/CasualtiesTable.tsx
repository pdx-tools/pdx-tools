import { useCallback, useEffect, useMemo, useState } from "react";
import { useVisualizationDispatch } from "@/components/viz/visualization-context";
import type { CountryLosses } from "@/features/eu4/types/models";
import { useAnalysisWorker } from "@/features/eu4/worker";
import { useTagFilter } from "@/features/eu4/store";
import { formatInt } from "@/lib/format";
import { Flag } from "@/features/eu4/components/avatars";
import { createCsv } from "@/lib/csv";
import { Alert } from "@/components/Alert";
import { LoadingState } from "@/components/LoadingState";
import { createColumnHelper } from "@/lib/tanstack-table";
import { Table } from "@/components/Table";
import { DataTable, drilldownColumn } from "@/components/DataTable";
import { ToggleGroup } from "@/components/ToggleGroup";
import { SheetExpansion } from "../../../components/SheetExpansion";
import { BattleView } from "../BattleView";
import { CasualtiesWarTable, lossColumns, totals } from "./CasualtiesWarTable";
import type { Domain } from "./CasualtiesWarTable";

const csvKeys: (keyof CountryLosses)[] = [
  "tag",
  "name",
  "infantryBattle",
  "cavalryBattle",
  "artilleryBattle",
  "landTotalBattle",
  "infantryAttrition",
  "cavalryAttrition",
  "artilleryAttrition",
  "landTotalAttrition",
  "landTotal",
  "heavyShipBattle",
  "lightShipBattle",
  "galleyShipBattle",
  "transportShipBattle",
  "navyTotalBattle",
  "heavyShipCapture",
  "lightShipCapture",
  "galleyShipCapture",
  "transportShipCapture",
  "navyTotalCapture",
  "heavyShipAttrition",
  "lightShipAttrition",
  "galleyShipAttrition",
  "transportShipAttrition",
  "navyTotalAttrition",
  "navyTotal",
];

const columnHelper = createColumnHelper<CountryLosses>();
const countryColumn = columnHelper.accessor("name", {
  sortFn: "text",
  header: ({ column }) => <Table.ColumnHeader column={column} title="Country" />,
  // The flag opens the country drawer, as flags do; the rest of the row opens the breakdown
  cell: ({ row }) => (
    <Flag tag={row.original.tag} name={row.original.name}>
      <span className="flex items-center gap-x-2">
        <Flag.Tooltip asChild>
          <Flag.DrawerTrigger>
            <Flag.Image />
          </Flag.DrawerTrigger>
        </Flag.Tooltip>
        <Flag.CountryName />
      </span>
    </Flag>
  ),
});

const attritionShareColumn = (domain: Domain) => {
  const { attrition, total } = totals[domain];
  return columnHelper.accessor((x) => (x[total] ? x[attrition] / x[total] : 0), {
    id: "attritionShare",
    sortFn: "basic",
    header: ({ column }) => <Table.ColumnHeader column={column} title="Attrition %" />,
    meta: { className: "text-right" },
    cell: (info) => `${formatInt(info.getValue() * 100)}%`,
  });
};

export const CasualtiesTable = () => {
  const filter = useTagFilter();
  const { data, error } = useAnalysisWorker(
    useCallback((worker) => worker.eu4GetCountriesWarLosses(filter), [filter]),
  );
  const visualizationDispatch = useVisualizationDispatch();
  const [domain, setDomain] = useState<Domain>("land");
  const [selected, setSelected] = useState<CountryLosses | null>(null);
  const [war, setWar] = useState<string | null>(null);
  const columns = useMemo(
    () => [
      countryColumn,
      ...lossColumns<CountryLosses>(domain),
      attritionShareColumn(domain),
      drilldownColumn<CountryLosses>(),
    ],
    [domain],
  );

  useEffect(() => {
    visualizationDispatch({
      type: "update-csv-data",
      getCsvData: async () => createCsv(data ?? [], csvKeys),
    });
  }, [data, visualizationDispatch]);

  return (
    <div className="flex flex-col gap-4">
      <ToggleGroup
        type="single"
        aria-label="Domain"
        className="inline-flex self-start rounded-md bg-gray-100 p-1 dark:bg-slate-800"
        value={domain}
        onValueChange={(x) => x && setDomain(x as Domain)}
      >
        <ToggleGroup.Item variant="segment" value={"land" satisfies Domain}>
          Land
        </ToggleGroup.Item>
        <ToggleGroup.Item variant="segment" value={"naval" satisfies Domain}>
          Naval
        </ToggleGroup.Item>
      </ToggleGroup>
      {error ? (
        <Alert.Error msg={error} />
      ) : data === undefined ? (
        <LoadingState />
      ) : (
        <DataTable
          key={domain}
          columns={columns}
          data={data}
          pagination={true}
          initialSorting={[{ id: totals[domain].total, desc: true }]}
          onRow={{
            press: (x) => {
              setSelected(x);
              setWar(null);
            },
          }}
        />
      )}
      <SheetExpansion
        title={war ?? (selected && <Flag tag={selected.tag} name={selected.name} />)}
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) {
            setSelected(null);
            setWar(null);
          }
        }}
        onBack={war === null ? undefined : () => setWar(null)}
      >
        {war !== null ? (
          <BattleView warName={war} />
        ) : (
          selected && (
            <CasualtiesWarTable
              key={selected.tag}
              record={selected}
              domain={domain}
              onWar={setWar}
            />
          )
        )}
      </SheetExpansion>
    </div>
  );
};
