import { Fragment, useMemo } from "react";
import type { ReactNode } from "react";
import { dayNumber, DAYS_PER_YEAR } from "@/features/timeline/date";
import type { CountryDetail } from "@/wasm/wasm_eu5";
import { DataTable, NameLink, Swatch, useOpen } from "../../panel";
import type { Column } from "../../panel";
import { landOf, NONE, POP_TYPES, popGroups, useTables, worldScope } from "../../tables";
import type { CountryLand, PopGroup, Tables } from "../../tables";
import { useEu5GroupSave, useEu5SaveDate, useEu5Timeline } from "../../store";
import { useEu5Trigger } from "../../useEu5Trigger";
import { landHistory, lastMoves } from "./figures";
import type { BuildingKind, LandHistory } from "./figures";

/** What every tab of a country reads */
export type World = Pick<Tables, "countries" | "locations" | "trade"> & {
  /** Sums over all land of each country */
  land: CountryLand;
};

export function useWorld(): World | undefined {
  const tables = useTables("countries", "locations", "trade");
  return useMemo(() => {
    if (!tables) return undefined;
    const { countries, locations, trade } = tables;
    return { countries, locations, trade, land: landOf(tables, worldScope(locations)) };
  }, [tables]);
}

export function useCountryDetail(row: number): CountryDetail | undefined {
  const { data, error, loading } = useEu5Trigger(
    (engine) => engine.queries.getCountryDetail(row),
    [row],
  );
  if (error) throw error;
  return loading ? undefined : data;
}

/** Land that came and went since the start of the save's record, or else with the last change of each location */
export type LandMoves = LandHistory & {
  /** The save dates its owners. Without that, only `gained` and `lost` have entries. */
  isDated: boolean;
};

/** Land that came within so many years is recent. */
export const RECENT_YEARS = 10;

/** Undefined until the owners are read */
export function useLandMoves({ countries, locations }: World, row: number): LandMoves | undefined {
  const ownership = useTables("ownership")?.ownership;
  const start = dayNumber(useEu5Timeline().start);
  const recent = Math.max(start, dayNumber(useEu5SaveDate()) - RECENT_YEARS * DAYS_PER_YEAR);
  return useMemo(() => {
    if (!ownership) return undefined;
    if (ownership.day.length === 0) {
      const { gained, lost } = lastMoves({ countries, locations }, row);
      return { isDated: false, gained, lost, given: [], recent: null, changes: [] };
    }
    const isSubject = (other: number) => countries.overlord[other] === row;
    return { isDated: true, ...landHistory(ownership, row, start, isSubject, recent) };
  }, [ownership, countries, locations, row, start, recent]);
}

/** The scope line: what there is of these, with dots between them */
export function Dotted({ children }: { children: ReactNode[] }) {
  return children.filter(Boolean).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && " \u00b7 "}
      {part}
    </Fragment>
  ));
}

/** A country's name in running text, with who plays it in a group's save */
export function CountryText({ countries, row }: Pick<World, "countries"> & { row: number }) {
  const open = useOpen();
  const player = usePlayer(countries, row);
  return (
    <>
      <NameLink land={{ kind: "country", row }} onOpen={() => open.country(row)}>
        {countries.refs[row].country.name}
      </NameLink>
      {player && ` ${player}`}
    </>
  );
}

/** Who plays a country, in a group's save only: elsewhere everybody knows. */
export function usePlayer({ player }: Tables["countries"], row: number): string {
  return useEu5GroupSave() ? player[row] : "";
}

const mostPeople = { key: "people" };

/** The people of the locations that `isIn` takes, for the three tables of a tab */
export const peopleOf = (pops: Tables["pops"], isIn: (location: number) => boolean) => ({
  kind: popGroups(pops, "kind", isIn),
  religion: popGroups(pops, "religion", isIn),
  culture: popGroups(pops, "culture", isIn),
});

/** A kind of building in a table. The row `NONE` is for all that stands abroad. */
export const buildingColumns = (kinds: readonly string[]): Column<BuildingKind>[] => [
  {
    key: "name",
    head: "Buildings",
    form: "text",
    w: 1,
    value: ({ row }) => (row === NONE ? "Abroad" : kinds[row]),
  },
  { key: "levels", head: "Levels", form: "count", w: 1, value: ({ levels }) => levels, sum: "add" },
  {
    key: "workers",
    head: "Workers",
    form: "people",
    w: 1,
    value: ({ workers }) => workers,
    sum: "add",
  },
];

interface PeopleTable {
  groups: readonly PopGroup[];
  /** The people whose shares the rows are, */
  people: number;
  /** and where they live */
  of: "country" | "location";
}

/** The columns of every table of people: how many, and what part of the whole */
const peopleColumns = (
  { people: all, of }: PeopleTable,
  name: Pick<Column<PopGroup>, "head" | "value" | "cell">,
  head = "People",
): Column<PopGroup>[] => [
  { ...name, key: "name", form: "text", w: 1 },
  { key: "people", head, form: "people", w: 1, value: ({ people }) => people, sum: "add" },
  {
    key: "share",
    head: `% of ${of}`,
    form: "percent",
    w: 1,
    value: ({ people }) => people / all,
    sum: "add",
  },
];

export const literacyColumn: Column<PopGroup> = {
  key: "literacy",
  head: "Literacy",
  form: "percent",
  w: 2,
  value: (group) => group.literate / group.people,
  sum: { of: (group) => group.literate, per: (group) => group.people },
};

export const locationsColumn: Column<PopGroup> = {
  key: "locations",
  head: "Largest in",
  form: "count",
  w: 2,
  value: (group) => group.locations,
};

export function PopTypes(table: PeopleTable) {
  return (
    <DataTable
      rows={table.groups}
      columns={[
        ...peopleColumns(table, { head: "Pop types", value: ({ row }) => POP_TYPES[row] }),
        literacyColumn,
      ]}
      sort={mostPeople}
      empty="No people."
    />
  );
}

export function Religions({
  religions,
  columns,
  ...table
}: PeopleTable & {
  religions: Tables["pops"]["religions"];
  /** After the share */
  columns: readonly Column<PopGroup>[];
}) {
  const name = {
    head: "Religions",
    value: ({ row }: PopGroup) => religions[row].name,
    cell: ({ row }: PopGroup) => (
      <>
        <Swatch color={religions[row].colorHex} />
        <span className="min-w-0 truncate">{religions[row].name}</span>
      </>
    ),
  };
  return (
    <DataTable
      rows={table.groups}
      columns={[...peopleColumns(table, name, "Followers"), ...columns]}
      sort={mostPeople}
      first={5}
      other
      empty="No people."
    />
  );
}

export const cultureName = (cultures: string[], row: number) => cultures[row] ?? "Unknown";

export function Cultures({
  cultures,
  columns,
  ...table
}: PeopleTable & {
  cultures: string[];
  /** After the share */
  columns: readonly Column<PopGroup>[];
}) {
  const name = {
    head: "Cultures",
    value: ({ row }: PopGroup) => cultureName(cultures, row),
  };
  return (
    <DataTable
      rows={table.groups}
      columns={[...peopleColumns(table, name), ...columns]}
      sort={mostPeople}
      first={5}
      other
      empty="No people."
    />
  );
}
