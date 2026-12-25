import { useMemo } from "react";
import { dayNumber, DAYS_PER_YEAR, yearOf } from "@/features/timeline/date";
import type { MapMode } from "@/wasm/wasm_eu5";
import {
  Columns,
  CountryCell,
  DataTable,
  ownerName,
  useNarrowed,
  useSet,
  Waiting,
} from "../../panel";
import { useEu5MapMode, useEu5SaveDate, useEu5Timeline } from "../../store";
import { NONE, UNKNOWN, useTables } from "../../tables";
import type { TableName, Tables } from "../../tables";
import { lost } from "../land/measures";
import { RgoScatter } from "../trade/RgoScatter";
import type { CountryTab } from "./CountryPanel";
import { mainReligions, ownLevels, placesOf, provincesOf } from "./figures";
import type { Move, Place } from "./figures";
import { ControlScatter, fewLevels, FEWEST, LAYOUTS, placeColumns, provinceColumns } from "./land";
import { useLandMoves } from "./parts";
import type { LandMoves, World } from "./parts";

/** The tables that the columns of a map need */
const NEEDS: Partial<Record<MapMode, TableName[]>> = {
  buildingLevels: ["buildings"],
  religion: ["pops"],
};

export function LocationsTab({ world, row }: CountryTab) {
  const mode = useEu5MapMode();
  useSet("location", `${row} ${mode}`);
  const tables: Partial<Tables> | undefined = useTables(...(NEEDS[mode] ?? []));
  const moves = useLandMoves(world, row);
  return tables && moves ? (
    // Another map has another first order.
    <Locations key={mode} world={world} row={row} mode={mode} tables={tables} moves={moves} />
  ) : (
    <Waiting title="Locations" />
  );
}

function Locations({
  world,
  row,
  mode,
  tables: { buildings, pops },
  moves,
}: CountryTab & { mode: MapMode; tables: Partial<Tables>; moves: LandMoves }) {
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
      {places.length > 0 && (
        <Columns>
          {chart === "rgo" && <RgoChart locations={locations} places={places} />}
          {chart === "control" && <ControlChart places={places} taken={moves.taken} />}
          <DataTable
            rows={places}
            subject="location"
            columns={columns}
            sort={{ key: lead }}
            other
          />
        </Columns>
      )}
      <Columns>
        <Provinces places={places} mode={mode} />
        <Moves world={world} row={row} moves={moves} />
      </Columns>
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
  if (made.length < FEWEST) return null;
  return <RgoScatter locations={locations} rows={made} label={label} />;
}

function ControlChart({ places, taken }: { places: readonly Place[]; taken: LandMoves["taken"] }) {
  const today = dayNumber(useEu5SaveDate());
  const keys = useMemo(() => {
    // A place without a ring would pass for one that was held longer.
    if ([...taken.values()].includes(NONE)) return [];
    const recent = today - 10 * DAYS_PER_YEAR;
    const has = ({ row }: Place) => (taken.get(row) ?? -Infinity) > recent;
    return [{ label: "Owned under 10 years", has, mark: "ring" as const }];
  }, [taken, today]);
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

const yearsOf = ({ days }: Move) => {
  const dated = days.filter((day) => day !== NONE);
  const years = [...new Set(dated.map(yearOf))].sort((a, b) => a - b);
  const text = years.length < 3 ? years : [`${years[0]} to ${years[years.length - 1]}`];
  return [...text, ...(dated.length < days.length ? ["undated"] : [])].join(", ");
};

export function Moves({
  world: { countries },
  row,
  moves: { isDated, gained, lost, given },
}: CountryTab & { moves: LandMoves }) {
  const { start } = useEu5Timeline();
  const nameOf = (row: number, unowned: string) =>
    row === NONE ? unowned : ownerName(countries, row);
  const tables = [
    {
      title: isDated ? `Gained since ${start.year}` : "Last taken from",
      moves: gained,
      unowned: "Settled",
    },
    {
      title: isDated ? `Lost since ${start.year}` : "Last lost to",
      moves: lost,
      unowned: "Unowned",
    },
    { title: "Now held by subjects", moves: given, unowned: "Unowned" },
  ].filter(({ moves }) => moves.length > 0);
  if (tables.length === 0) return null;
  return (
    <div className="grid gap-y-[22px]">
      {tables.map(({ title, moves, unowned }) => (
        <DataTable
          key={`${row} ${title}`}
          rows={moves}
          columns={[
            {
              key: "name",
              head: title,
              form: "text",
              w: 1,
              value: ({ row }) => nameOf(row, unowned),
              cell: ({ row }) =>
                row === NONE ? unowned : <CountryCell countries={countries} row={row} />,
            },
            {
              key: "years",
              head: "Year",
              form: "text",
              w: 2,
              value: yearsOf,
            },
            {
              key: "locations",
              head: "Locations",
              form: "count",
              w: 1,
              value: ({ locations }) => locations,
              sum: "add",
              bar: false,
            },
          ]}
          sort={{ key: "locations" }}
          first={5}
          tail={({ row }) => row === UNKNOWN}
          // The last change of each location says nothing of all that came or went.
          total={isDated}
          other
        />
      ))}
    </div>
  );
}
