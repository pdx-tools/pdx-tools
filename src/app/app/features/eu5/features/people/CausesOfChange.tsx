import { useMemo } from "react";
import {
  countryHead,
  firstRows,
  ofSubjects,
  scopeName,
  ShadedGrid,
  useNarrowed,
  useOpen,
  Waiting,
} from "../../panel";
import type { Head } from "../../panel";
import { byCountry, NONE, showsWorld, useTables } from "../../tables";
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
  // For each 1,000 people of the world, whole wars round to nothing.
  const people = view.rows.reduce(
    (sum, { row, people }) => (!ids || ids.has(row) ? sum + people : sum),
    0,
  );
  return (
    <ChangeLastMonth
      groups={left}
      people={showsWorld(view.scope) ? undefined : people}
      of={ofSubjects("country", ids?.size)}
    />
  );
}

/** What the month did to each country, for each 1,000 of its people. The largest loss comes first. */
function ByCountry({ view, groups }: { view: View; groups: ReadonlyMap<number, number[]> }) {
  const open = useOpen();
  const { rows, cols, whole } = useMemo(() => {
    const ratesOf = (sums: readonly number[], people: number) =>
      sums.map((sum) => (sum / people) * 1000);
    const countries = view.rows.filter(({ people }) => people > 0);
    const all = CAUSES.map((_, cause) =>
      [...groups.values()].reduce((sum, sums) => sum + sums[cause], 0),
    );
    const {
      causes,
      rows: [month, ...months],
    } = foldCauses([
      ratesOf(all, view.people),
      ...countries.map(({ row, people }) =>
        ratesOf(groups.get(row) ?? CAUSES.map(() => 0), people),
      ),
    ]);
    return {
      rows: countries
        .map((country, i) => ({ ...countryHead(country, open), ...months[i] }))
        .sort((a, b) => a.net - b.net),
      cols: causes.map((row): Head => ({ row, name: CAUSES[row] })),
      whole: {
        name: scopeName(view.scope),
        value: ({ row }: Head) => month.rates[row],
        end: month.net,
      },
    };
  }, [view, groups, open]);
  return (
    <ShadedGrid
      title="Countries"
      measure="Change last month, per 1,000 people"
      rows={rows}
      cols={cols}
      subject="country"
      value={({ rates }, { row }) => rates[row]}
      form="amount"
      signed
      figures
      whole={whole}
      end={{ head: "Net", form: "amount", value: ({ net }) => net }}
    />
  );
}
