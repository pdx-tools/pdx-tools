import { useMemo } from "react";
import { Waiting } from "@/components/panel/Panel";
import { ShadedGrid } from "@/components/panel/ShadedGrid";
import { useNarrowed } from "@/components/panel/set";
import { countryHead, firstRows, ofSubjects, scopeName, useOpen } from "../../panel";
import type { Head } from "@/components/panel/ShadedGrid";
import { byCountry, NONE, useTables } from "../../tables";
import type { Tables } from "../../tables";
import { CAUSES, changeBy, foldCauses } from "./causes";
import { ChangeLastMonth } from "./Change";
import type { View } from "./figures";

/** Why there are more or fewer people on the land in the scope than a month ago */
export function CausesOfChange({
  tables: { locations },
  view,
}: {
  tables: Pick<Tables, "locations">;
  view: View;
}) {
  const populationChange = useTables("populationChange")?.populationChange;
  const groups = useMemo(
    () =>
      populationChange &&
      changeBy({ locations, populationChange }, (location) => {
        const owner = locations.owner[location];
        return view.scope.mask[location] && owner !== NONE ? owner : undefined;
      }),
    [locations, populationChange, view],
  );
  // The grid of countries narrows its own rows.
  const ids = useNarrowed("country")?.rows;
  const left = useMemo(
    () => (ids ? new Map([...(groups ?? [])].filter(([country]) => ids.has(country))) : groups),
    [groups, ids],
  );
  if (!groups || !left) return <Waiting title="Change last month" rows={CAUSES.length} />;
  // As many as the table above shows at once
  const { length } = view.rows;
  if (byCountry(view.scope) && length > 1 && length <= firstRows(view.scope, length))
    return <ByCountry view={view} groups={groups} />;
  return <ChangeLastMonth groups={left} of={ofSubjects("country", ids?.size)} />;
}

/** What the month did to the people of each country. The largest loss comes first. */
function ByCountry({ view, groups }: { view: View; groups: ReadonlyMap<number, number[]> }) {
  const open = useOpen();
  const { rows, cols, whole } = useMemo(() => {
    const countries = view.rows.filter(({ people }) => people > 0);
    const all = CAUSES.map((_, cause) =>
      [...groups.values()].reduce((sum, sums) => sum + sums[cause], 0),
    );
    const {
      causes,
      rows: [month, ...months],
    } = foldCauses([
      { people: view.people, sums: all },
      ...countries.map(({ row, people }) => ({
        people,
        sums: groups.get(row) ?? CAUSES.map(() => 0),
      })),
    ]);
    return {
      rows: countries
        .map((country, i) => ({ ...countryHead(country, open), ...months[i] }))
        .sort((a, b) => a.net - b.net),
      cols: causes.map((row): Head => ({ row, name: CAUSES[row] })),
      whole: {
        name: scopeName(view.scope),
        value: ({ row }: Head) => month.sums[row],
        end: month.net,
      },
    };
  }, [view, groups, open]);
  return (
    <ShadedGrid
      title="Countries"
      measure="Change last month, people"
      rows={rows}
      cols={cols}
      subject="country"
      value={({ sums }, { row }) => sums[row]}
      form="people"
      signed
      figures
      whole={whole}
      end={{ head: "Net", form: "people", value: ({ net }) => net }}
    />
  );
}
