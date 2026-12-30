import { useMemo } from "react";
import { BreakdownHistory } from "../../history/BreakdownHistory";
import { DataTable } from "@/components/panel/DataTable";
import { Columns, Waiting } from "@/components/panel/Panel";
import { ShadedGrid } from "@/components/panel/ShadedGrid";
import { useSet } from "@/components/panel/set";
import { LOCATION_RANKS, POP_TYPES, settlementsOf, useTables } from "../../tables";
import type { PopGroup } from "../../tables";
import type { CountryTab } from "./CountryPanel";
import { mixedCultures, sumGroups } from "./figures";
import type { People } from "./figures";
import { Cultures, cultureName, locationsColumn, peopleOf, PopTypes, Religions } from "./parts";

export function PeopleTab({ world, row }: CountryTab) {
  useSet(null, row);
  const { locations, land } = world;
  const pops = useTables("pops")?.pops;
  const people = useMemo(
    () => pops && peopleOf(pops, (location) => locations.owner[location] === row),
    [pops, locations, row],
  );
  const mixed = useMemo(() => people && mixedCultures(people.culture), [people]);
  const count = land.people[row];
  const whole = { people: count, of: "country" as const };
  if (!pops || !people)
    return (
      <Columns>
        <Waiting title="Pop types" rows={POP_TYPES.length} />
        <Waiting title="Religions" rows={5} />
      </Columns>
    );
  return (
    <>
      <Columns>
        <PopTypes {...whole} groups={people.kind} />
        <Religions
          {...whole}
          groups={people.religion}
          religions={pops.religions}
          columns={[locationsColumn]}
        />
      </Columns>
      <Columns>
        {mixed ? (
          <CultureGrid {...mixed} names={pops.cultures} />
        ) : (
          <Cultures
            {...whole}
            groups={people.culture}
            cultures={pops.cultures}
            columns={[locationsColumn]}
          />
        )}
        <Settlements world={world} row={row} />
      </Columns>
      <BreakdownHistory
        dimension="religion"
        countryId={world.countries.id[row]}
        religions={pops.religions}
      />
    </>
  );
}

const KINDS = POP_TYPES.map((name, row) => ({ row, name }));
const shareOf = (group: People, kind: number) => group.kinds[kind] / group.people;

/** How the peoples of a mixed country live. Each row adds up to all people of the culture. */
function CultureGrid({ rows, drawn, names }: { rows: PopGroup[]; drawn: number; names: string[] }) {
  const all = sumGroups(rows);
  const rest = sumGroups(rows.slice(drawn));
  return (
    <ShadedGrid
      title="Cultures"
      measure="% of each culture"
      cols={KINDS}
      rows={rows.map((group) => ({ ...group, name: cultureName(names, group.row) }))}
      value={(group, kind) => shareOf(group, kind.row)}
      form="percent"
      figures
      end={{ head: "People", form: "people", value: ({ people }) => people }}
      whole={{ name: "All", value: (kind) => shareOf(all, kind.row), end: all.people }}
      top={drawn}
      rule="from 1% of people"
      {...(rest.people > 0 && {
        rest: {
          name: `Other \u00b7 ${rows.length - drawn}`,
          value: (kind) => shareOf(rest, kind.row),
          end: rest.people,
        },
      })}
    />
  );
}

function Settlements({ world: { locations, land }, row }: CountryTab) {
  const ranks = useMemo(
    () => settlementsOf(locations, (location) => locations.owner[location] === row),
    [locations, row],
  );
  return (
    <DataTable
      rows={ranks}
      columns={[
        {
          key: "name",
          head: "Settlements",
          form: "text",
          w: 1,
          value: ({ row }) => LOCATION_RANKS[row],
        },
        { key: "people", head: "People", form: "people", w: 1, value: ({ people }) => people },
        {
          key: "share",
          head: "% of country",
          form: "percent",
          w: 1,
          value: ({ people }) => people / land.people[row],
        },
        {
          key: "locations",
          head: "Locations",
          form: "count",
          w: 2,
          value: ({ locations }) => locations,
        },
      ]}
      sort={{ key: "people" }}
      empty="No locations."
    />
  );
}
