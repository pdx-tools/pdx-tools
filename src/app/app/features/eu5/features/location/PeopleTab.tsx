import { useMemo } from "react";
import { Columns, Waiting } from "@/components/panel/Panel";
import { useSet } from "@/components/panel/set";
import type { Column } from "@/components/panel/DataTable";
import { POP_TYPES, useTables } from "../../tables";
import type { PopGroup } from "../../tables";
import { changeBy } from "../people/causes";
import { ChangeLastMonth } from "../people/Change";
import { Cultures, literacyColumn, peopleOf, PopTypes, Religions } from "../country/parts";
import type { LocationTab } from "./LocationPanel";

export function PeopleTab({ world: { locations }, place }: LocationTab) {
  useSet(null, place.row);
  const pops = useTables("pops")?.pops;
  const populationChange = useTables("populationChange")?.populationChange;
  const people = useMemo(
    () => pops && peopleOf(pops, (location) => location === place.row),
    [pops, place.row],
  );
  const causes = useMemo(
    () =>
      populationChange &&
      changeBy({ locations, populationChange }, (row) => (row === place.row ? row : undefined)),
    [locations, populationChange, place.row],
  );
  const whole = { people: place.people, of: "location" as const };
  // They join all at once: with one of them missing, a row would not add up.
  const kinds = people?.kind.map(({ row }): Column<PopGroup> => ({
    key: POP_TYPES[row],
    head: POP_TYPES[row],
    form: "people",
    w: 4,
    value: (group) => group.kinds[row],
    sum: "add",
  }));
  if (!pops || !people || !kinds)
    return (
      <Columns>
        <Waiting title="Pop types" rows={5} />
        <Waiting title="Religions" rows={2} />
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
          columns={[literacyColumn]}
        />
      </Columns>
      <Cultures
        {...whole}
        groups={people.culture}
        cultures={pops.cultures}
        columns={[literacyColumn, ...kinds]}
      />
      {/* The natural change alone is a line of the summary. */}
      {causes?.get(place.row)?.some((people, cause) => cause > 0 && Math.abs(people) >= 0.5) && (
        <ChangeLastMonth groups={causes} />
      )}
    </>
  );
}
