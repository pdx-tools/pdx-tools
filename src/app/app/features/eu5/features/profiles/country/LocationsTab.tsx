import { useEu5Engine } from "../../../store";
import { useJumpToEntity } from "../../../useJumpToEntity";
import {
  formatCount,
  formatExactCount,
  formatExactPercent,
  formatFixed,
  formatPercent,
} from "../../../numberFormatting";
import { createColumnHelper } from "@/lib/tanstack-table";
import { Eu5DataTable, Eu5MapDataTable } from "../../../components";
import type { LocationRow, MapMode } from "@/wasm/wasm_eu5";
import type { AppRow } from "@/lib/tanstack-table";
import { CountryLink, MarketLink } from "../EntityLink";
import { usePanelNav } from "../PanelNavContext";
import { LocationLink } from "../LocationLink";
import { LocationDistributionChart } from "../../insights/LocationDistributionChart";
import { bucketLocations } from "../../insights/bucketLocations";

const columnHelper = createColumnHelper<LocationRow>();

function NameCell({ row }: { row: AppRow<LocationRow> }) {
  const engine = useEu5Engine();
  const nav = usePanelNav();
  const jumpToEntity = useJumpToEntity();
  return (
    <LocationLink
      location={row.original.location}
      className="text-xs"
      onActivate={(location) => {
        jumpToEntity(location.key);
        if (nav.stack.length > 0) {
          nav.push({ kind: "location", location: { key: location.key, name: location.name } });
        } else {
          void engine.commands.setFocusedLocation(location.key);
        }
      }}
    />
  );
}

const columns = [
  columnHelper.accessor("location", {
    id: "location",
    sortFn: "text",
    meta: Eu5DataTable.meta({ headerLabel: "Location", variant: "pin" }),
    cell: ({ row }) => <NameCell row={row} />,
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
    // Compact, so the table fits the inset; the exact count is behind it.
    meta: Eu5DataTable.meta({ headerLabel: "Pop", variant: "num", exact: formatExactCount }),
    cell: (info) => (
      <Eu5DataTable.NumericCell>{formatCount(info.getValue())}</Eu5DataTable.NumericCell>
    ),
  }),
  columnHelper.accessor("control", {
    sortFn: "basic",
    meta: Eu5DataTable.meta({
      headerLabel: "Control",
      variant: "num",
      exact: formatExactPercent,
    }),
    cell: (info) => (
      <Eu5DataTable.NumericCell>{formatPercent(info.getValue())}</Eu5DataTable.NumericCell>
    ),
  }),
  columnHelper.accessor("wealth", {
    sortFn: "basic",
    meta: Eu5DataTable.meta({ headerLabel: "Wealth", variant: "num" }),
    cell: (info) => (
      <Eu5DataTable.NumericCell>{formatFixed(info.getValue(), 1)}</Eu5DataTable.NumericCell>
    ),
  }),
  columnHelper.accessor("taxBase", {
    sortFn: "basic",
    meta: Eu5DataTable.meta({ headerLabel: "Tax Base", variant: "num" }),
    cell: (info) => (
      <Eu5DataTable.NumericCell>{formatFixed(info.getValue(), 1)}</Eu5DataTable.NumericCell>
    ),
  }),
  columnHelper.accessor((row) => row.wealth - row.taxBase, {
    id: "unrealizedTaxBase",
    sortFn: "basic",
    meta: Eu5DataTable.meta({
      secondary: true,
      headerLabel: "Tax Base Gap",
      variant: "num",
      term: "taxGap",
    }),
    cell: (info) => (
      <Eu5DataTable.NumericCell>{formatFixed(info.getValue(), 1)}</Eu5DataTable.NumericCell>
    ),
  }),
  columnHelper.accessor((row) => row.owner?.country.name ?? "", {
    id: "owner",
    sortFn: "text",
    meta: Eu5DataTable.meta({ secondary: true, headerLabel: "Owner" }),
    cell: ({ row }) =>
      row.original.owner ? <CountryLink country={row.original.owner} aligned /> : null,
  }),
  columnHelper.accessor((row) => row.market?.market.name ?? "", {
    id: "market",
    sortFn: "text",
    meta: Eu5DataTable.meta({ secondary: true, headerLabel: "Market" }),
    cell: ({ row }) =>
      row.original.market ? <MarketLink market={row.original.market} aligned /> : null,
  }),
];

const SORT_BY_MODE: Partial<Record<MapMode, { id: string; desc: boolean }>> = {
  development: { id: "development", desc: true },
  population: { id: "population", desc: true },
  control: { id: "control", desc: true },
  rgoLevel: { id: "development", desc: true },
  buildingLevels: { id: "development", desc: true },
  wealth: { id: "wealth", desc: true },
  unrealizedTaxBase: { id: "unrealizedTaxBase", desc: true },
  stateEfficacy: { id: "development", desc: true },
  political: { id: "development", desc: true },
  markets: { id: "market", desc: false },
  religion: { id: "location", desc: false },
  populationGrowth: { id: "population", desc: true },
};

export function LocationsTabContent({
  locations,
  mode,
}: {
  locations: LocationRow[];
  mode: MapMode;
}) {
  const sort = SORT_BY_MODE[mode] ?? { id: "development", desc: true };

  const developmentDistribution = bucketLocations(
    "Development",
    locations.map((location) => location.development),
  );
  const controlDistribution = bucketLocations(
    "Control (%)",
    locations.map((location) => location.control * 100),
  );

  return (
    <div className="flex flex-col gap-4">
      <LocationDistributionChart distribution={developmentDistribution} />
      <LocationDistributionChart distribution={controlDistribution} />
      <Eu5MapDataTable
        key={mode}
        columns={columns}
        data={locations}
        getRowHoverTarget={(row) => ({ kind: "location", locationIdx: row.location.key })}
        initialSorting={[sort]}
        pagination
      />
    </div>
  );
}
