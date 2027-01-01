import { useMemo } from "react";
import type { LandTable, MapMode } from "@/wasm/wasm_eu5";
import { DataTable } from "@/components/panel/DataTable";
import { Columns, Waiting } from "@/components/panel/Panel";
import { useNarrowed, useSet } from "@/components/panel/set";
import { useEu5MapMode } from "../../store";
import { NONE, useTables } from "../../tables";
import type { TableName, Tables } from "../../tables";
import { lost } from "../land/measures";
import { RgoScatter } from "../trade/RgoScatter";
import type { CountryTab } from "./CountryPanel";
import { mainReligions, ownLevels, placesOf, provincesOf } from "./figures";
import type { Place } from "./figures";
import { ControlScatter, fewLevels, LAYOUTS, placeColumns, provinceColumns } from "./land";
import type { LandMoves, World } from "./parts";

/** Land that came within so many years is recent, as `LandTable.recent` counts them. */
const RECENT_YEARS = 10;

/** The tables that the columns of a map need */
const NEEDS: Partial<Record<MapMode, TableName[]>> = {
  buildingLevels: ["buildings"],
  religion: ["pops"],
};

export function LocationsTab({ world, row, moves }: CountryTab & { moves: LandMoves | undefined }) {
  const mode = useEu5MapMode();
  useSet("location", `${row} ${mode}`);
  const tables: Partial<Tables> | undefined = useTables(...(NEEDS[mode] ?? []));
  return tables && moves ? (
    // Another map has another first order.
    <Locations
      key={mode}
      world={world}
      row={row}
      mode={mode}
      tables={tables}
      recent={moves.table?.recent}
    />
  ) : (
    <Waiting title="Locations" />
  );
}

function Locations({
  world,
  row,
  mode,
  tables: { buildings, pops },
  recent,
}: CountryTab & {
  mode: MapMode;
  tables: Partial<Tables>;
  recent: LandTable["recent"];
}) {
  const { locations, trade } = world;
  const places = useMemo(
    () => placesOf(locations, row, buildings && ownLevels({ buildings, locations })),
    [locations, row, buildings],
  );
  const columns = useMemo(() => {
    const religions = pops && mainReligions(pops, locations.location.length);
    return placeColumns(
      mode,
      { trade, locations },
      ({ row }) => religions && pops.religions[religions[row]],
    );
  }, [mode, trade, pops, locations]);
  const { lead, chart } = LAYOUTS[mode];

  return (
    <>
      <Columns>
        {chart === "rgo" && <RgoChart locations={locations} places={places} />}
        {chart === "control" && <ControlChart places={places} recent={recent} />}
        <DataTable rows={places} subject="location" columns={columns} sort={{ key: lead }} other />
      </Columns>
      <Provinces places={places} mode={mode} />
    </>
  );
}

function RgoChart({ locations, places }: Pick<World, "locations"> & { places: readonly Place[] }) {
  const isNarrowed = useNarrowed("location") !== null;
  const { made, few } = useMemo(() => {
    const made = places.filter((place) => place.good !== NONE);
    return { made, few: fewLevels(made) };
  }, [places]);
  // A drag asks for the names of what it left.
  const label = useMemo(() => few.slice(0, isNarrowed ? 12 : 3), [few, isNarrowed]);
  return <RgoScatter locations={locations} rows={made} label={label} />;
}

function ControlChart({
  places,
  recent,
}: {
  places: readonly Place[];
  recent: LandTable["recent"];
}) {
  const keys = useMemo(() => {
    // A place without a ring would pass for one that was held longer.
    if (!recent) return [];
    const rows = new Set(recent);
    const has = ({ row }: Place) => rows.has(row);
    return [{ label: `Owned under ${RECENT_YEARS} years`, has, mark: "ring" as const }];
  }, [recent]);
  // Those furthest along the curves, on every map: the places with the most tax stand in the crowd.
  const label = useMemo(() => {
    const named: Place[] = [];
    // One name speaks for a crowd, whose hairlines would run into each other.
    const isNear = (a: Place, b: Place) =>
      Math.abs(a.control - b.control) < 0.05 &&
      Math.abs(Math.log(a.development / b.development)) < 0.15;
    for (const place of places.toSorted((a, b) => lost(b) - lost(a))) {
      if (named.length === 5) break;
      if (!named.some((other) => isNear(other, place))) named.push(place);
    }
    return named.map(({ row }) => row);
  }, [places]);
  return <ControlScatter places={places} keys={keys} label={label} />;
}

/** The locations added up; those that a drag left, while it has. */
function Provinces({ places, mode }: { places: readonly Place[]; mode: MapMode }) {
  const ids = useNarrowed("location")?.rows;
  const some = useMemo(
    () => (ids ? places.filter(({ row }) => ids.has(row)) : places),
    [ids, places],
  );
  const provinces = useMemo(() => provincesOf(some), [some]);
  const columns = useMemo(() => provinceColumns(mode, ids?.size ?? null), [mode, ids]);
  if (provinces.length < 2) return null;
  const { lead } = LAYOUTS[mode];
  // Market access does not add up.
  const sort = ids || lead === "access" ? "count" : lead;
  return (
    <DataTable
      // A narrowed set goes by count, unless the reader chose an order.
      key={sort}
      rows={provinces}
      columns={columns}
      sort={{ key: sort }}
      first={6}
      other
    />
  );
}
