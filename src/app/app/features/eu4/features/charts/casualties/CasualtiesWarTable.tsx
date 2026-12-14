import { useCallback, useMemo } from "react";
import { useEu4Worker } from "@/features/eu4/worker";
import type { SingleCountryWarCasualties } from "@/features/eu4/worker/module";
import type { CountryLosses } from "@/features/eu4/types/models";
import type { Losses } from "@/features/eu4/utils/losses";
import { GameIconSprite } from "@/features/eu4/components/icons";
import { formatInt } from "@/lib/format";
import { Tooltip } from "@/components/Tooltip";
import { Alert } from "@/components/Alert";
import { LoadingState } from "@/components/LoadingState";
import { createColumnHelper } from "@/lib/tanstack-table";
import { Table } from "@/components/Table";
import { DataTable } from "@/components/DataTable";

export type Domain = "land" | "naval";

const units = {
  land: [
    ["infantry", "infantry"],
    ["cavalry", "cavalry"],
    ["artillery", "artillery"],
  ],
  naval: [
    ["heavy_ship", "heavyShip"],
    ["light_ship", "lightShip"],
    ["galley", "galleyShip"],
    ["transport", "transportShip"],
  ],
} as const;

type Metric = { title: string; key: keyof Losses; kind?: "Battle" | "Attrition" | "Capture" };
const metrics: Record<Domain, Metric[]> = {
  land: [
    { title: "Battle", key: "landTotalBattle", kind: "Battle" },
    { title: "Attrition", key: "landTotalAttrition", kind: "Attrition" },
    { title: "Total", key: "landTotal" },
  ],
  naval: [
    { title: "Sunk", key: "navyTotalBattle", kind: "Battle" },
    { title: "Captured", key: "navyTotalCapture", kind: "Capture" },
    { title: "Attrition", key: "navyTotalAttrition", kind: "Attrition" },
    { title: "Total", key: "navyTotal" },
  ],
};

export const totals = {
  land: { total: "landTotal", attrition: "landTotalAttrition" },
  naval: { total: "navyTotal", attrition: "navyTotalAttrition" },
} as const;

const LossCell = ({
  domain,
  metric,
  losses,
}: {
  domain: Domain;
  metric: Metric;
  losses: (key: keyof Losses) => number;
}) => {
  const value = formatInt(losses(metric.key));
  if (metric.kind === undefined) {
    return value;
  }

  return (
    <Tooltip>
      <Tooltip.Trigger asChild>
        <span>{value}</span>
      </Tooltip.Trigger>
      <Tooltip.Content className="flex flex-col gap-1 p-2">
        {units[domain].map(([sprite, unit]) => (
          <div key={unit} className="flex items-center justify-between gap-4">
            <GameIconSprite src={sprite} />
            {formatInt(losses(`${unit}${metric.kind}` as keyof Losses))}
          </div>
        ))}
      </Tooltip.Content>
    </Tooltip>
  );
};

/** The loss columns of a domain, with the per-unit split on hover */
export function lossColumns<T extends Losses>(domain: Domain) {
  const columnHelper = createColumnHelper<T>();
  return metrics[domain].map((metric) =>
    columnHelper.accessor((x: Losses) => x[metric.key], {
      id: metric.key,
      sortFn: "basic",
      header: ({ column }) => <Table.ColumnHeader column={column} title={metric.title} />,
      meta: { className: "text-right" },
      cell: ({ row }) => (
        <LossCell domain={domain} metric={metric} losses={(key) => row.original[key]} />
      ),
    }),
  );
}

const year = (date: string) => date.split("-")[0];
const columnHelper = createColumnHelper<SingleCountryWarCasualties>();
const warColumns = [
  columnHelper.accessor("war", {
    sortFn: "text",
    header: ({ column }) => <Table.ColumnHeader column={column} title="War" />,
    // Styled as a link: pressing the row opens the war's report
    cell: (info) => (
      <span className="text-sky-700 group-hover:underline dark:text-sky-400">
        {info.getValue()}
      </span>
    ),
  }),

  columnHelper.accessor("start", {
    sortFn: "alphanumeric",
    header: ({ column }) => <Table.ColumnHeader column={column} title="Years" />,
    meta: { className: "no-break" },
    cell: ({ row }) =>
      `${year(row.original.start)}–${row.original.end ? year(row.original.end) : ""}`,
  }),
];

export const CasualtiesWarTable = ({
  record,
  domain,
  onWar,
}: {
  record: CountryLosses;
  domain: Domain;
  onWar: (war: string) => void;
}) => {
  const { data: wars, error } = useEu4Worker(
    useCallback((worker) => worker.eu4GetSingleCountryCasualties(record.tag), [record.tag]),
  );
  const columns = useMemo(
    () => [...warColumns, ...lossColumns<SingleCountryWarCasualties>(domain)],
    [domain],
  );

  if (error) {
    return <Alert.Error msg={error} />;
  }

  if (wars === undefined) {
    return <LoadingState />;
  }

  const outside = (key: keyof Losses) => wars.reduce((acc, x) => acc - x[key], record[key]);
  return (
    <DataTable
      key={domain}
      columns={columns}
      data={wars}
      pagination={true}
      initialSorting={[{ id: totals[domain].total, desc: true }]}
      onRow={{ press: (row) => onWar(row.war) }}
      summary={
        <Table.Row>
          <Table.Cell colSpan={warColumns.length}>Outside wars</Table.Cell>
          {metrics[domain].map((metric) => (
            <Table.Cell key={metric.key} className="text-right">
              <LossCell domain={domain} metric={metric} losses={outside} />
            </Table.Cell>
          ))}
        </Table.Row>
      }
    />
  );
};
