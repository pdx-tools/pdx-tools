import { useMemo } from "react";
import type { ReactNode } from "react";
import { startOfYear } from "@/features/timeline/date";
import {
  Columns,
  countsOf,
  countryColumn,
  countryHead,
  DataTable,
  figure,
  firstRows,
  LocationName,
  middleDecade,
  Multiples,
  ofSubjects,
  ownerColumn,
  Panel,
  PanelWaiting,
  PEOPLE_FLOOR,
  Quiet,
  Scatter,
  Section,
  Series,
  shareHead,
  SMALL,
  useNarrowed,
  useOpen,
  useOwnCountry,
  useRemoveCountry,
  useSet,
} from "../../panel";
import type { Axis, Column, Curves } from "../../panel";
import { useEu5GroupSave } from "../../store";
import {
  LOCATION_RANKS,
  POP_TYPES,
  popGroups,
  recordedYears,
  recordIn,
  settlementsOf,
  useScope,
  useTables,
} from "../../tables";
import type { Scope, Tables } from "../../tables";
import { countriesBehind, ownedLand, viewOf } from "./figures";
import type { Country, View } from "./figures";
import { countryName } from "./parts";
import { known, perMillion, waysOf, workOf, worldWork } from "./work";

type PopulationTables = Pick<Tables, "countries" | "locations" | "pops" | "records">;

/** The countries that the world's chart draws */
const CHARTED = { text: "1M people", has: (c: Country) => c.people >= PEOPLE_FLOOR };
/** Countries with a name in the world's chart, and with a line in the record */
const NAMED = 10;

export function PopulationPanel() {
  useSet("country", "population");
  const tables = useTables("countries", "locations", "pops", "records");
  const scope = useScope();
  if (!tables || !scope) return <PanelWaiting name="Population" title="Countries" />;
  return <Population tables={tables} scope={scope} />;
}

function Population({ tables, scope }: { tables: PopulationTables; scope: Scope }) {
  const view = useMemo(() => viewOf(tables, scope), [tables, scope]);
  const urban = view.land.urban.reduce((a, b) => a + b, 0);
  return (
    <Panel
      name="Population"
      totals={[
        { label: "people", value: view.people, form: "people" },
        { label: "urban", value: urban / view.people || 0, form: "percent" },
        ...countsOf(view.scope, view.rows.length),
      ]}
    >
      <Countries tables={tables} view={view} />
      <Places tables={tables} view={view} />
      {view.scope.kind === "world" && <WorldRecord records={tables.records} people={view.people} />}
      <CountryRecords tables={tables} view={view} />
    </Panel>
  );
}

/** How many of the people work and what their work makes, which is what a country can raise */
function Countries({ tables, view }: { tables: PopulationTables; view: View }) {
  const open = useOpen();
  const own = useOwnCountry(tables.countries, view.scope);
  const isGroup = useEu5GroupSave();
  const remove = useRemoveCountry(tables.countries, view.scope);
  const isWorld = view.scope.kind === "world";
  const behind = useMemo(() => countriesBehind(tables, view.scope), [tables, view]);
  const isCharted = isWorld || behind !== undefined;

  const { columns, x, y, curves, waysFrom, label } = useMemo(() => {
    // The world behind has whole countries, and a filter can have a part of one.
    const world = worldWork(tables);
    const here = workOf(tables, view.scope);
    const work = (c: Country) => (c.whole ? world.countries : here)[c.row];
    const all = world.countries.reduce((sum, { people }) => sum + people, 0);
    const income = (c: Country) => (c.whole ? tables.countries.income[c.row] : null);
    const people = (c: Country) => c.people;
    const working = (c: Country) => known(work(c).working);
    const atWork = (c: Country) => known(work(c).working / c.people);
    const perWorker = (c: Country) => perMillion(work(c).tax, work(c).working);
    const columns: Column<Country>[] = [
      countryColumn(tables.countries, {
        head: "Countries",
      }),
      {
        key: "population",
        head: "Population",
        form: "people",
        w: 1,
        value: people,
        sum: "add",
        // The players' names take its place.
        bar: isGroup ? false : undefined,
      },
      {
        key: "working",
        head: "At work",
        form: "percent",
        w: 1,
        value: atWork,
        floor: SMALL,
        sum: { of: working, per: people },
      },
      {
        key: "free",
        head: "Available peasants",
        form: "people",
        w: 2,
        value: (c) => known(work(c).free),
        sum: "add",
      },
      {
        key: "perWorker",
        head: "Tax base per 1M at work",
        form: "perMillion",
        w: 3,
        value: perWorker,
        floor: SMALL,
        sum: { of: (c) => work(c).tax, per: (c) => (working(c) ?? 0) / 1e6 },
      },
      {
        key: "control",
        head: "Tax base kept",
        form: "percent",
        w: 3,
        value: (c) => (work(c).wealth > 0 ? work(c).tax / work(c).wealth : null),
        sum: { of: (c) => work(c).tax, per: (c) => work(c).wealth },
      },
      {
        key: "perMillion",
        head: "Income per 1M",
        form: "perMillion",
        w: 4,
        value: (c) => perMillion(income(c) ?? NaN, c.people),
        floor: SMALL,
        sum: { of: income, per: (c) => c.people / 1e6 },
      },
      {
        key: "share",
        head: "% of world",
        form: "percent",
        w: 4,
        value: (c) => c.people / all,
        sum: "add",
      },
    ];
    const x: Axis<Country> = {
      label: "% at work",
      short: "At work",
      form: "percent",
      partial: true,
      value: atWork,
    };
    const y: Axis<Country> = {
      label: "Tax base",
      unit: "ducats",
      per: "1M at work",
      form: "perMillion",
      value: perWorker,
    };
    const curves: Curves<Country> = {
      label: "Ducats per 1M people",
      form: "perMillion",
      value: (c) => perMillion(work(c).tax, c.people),
      y: (value, x) => value / x,
      only: { value: world.average, label: "World average per 1M people" },
    };
    const inScope = new Map(view.rows.map((c) => [c.row, work(c)]));
    const waysFrom = (row: number) => {
      const from = inScope.get(row) ?? world.countries[row];
      const now = figure(perMillion(from.tax, from.people) ?? 0, "perMillion");
      const ways = waysOf(from, world.highControl);
      const best = Math.max(...ways.map(({ result }) => result));
      return ways.map(({ by, share, perWorker, result }) => ({
        x: share,
        y: perWorker,
        strong: result === best,
        text: `${now} \u2192 ${figure(result, "perMillion")} ${
          by === "peasants"
            ? "with all available peasants at work"
            : `at ${Math.round(world.highControl * 100)}% control`
        }`,
      }));
    };
    const byPeople = view.rows.toSorted((a, b) => b.people - a.people).map(({ row }) => row);
    return {
      columns,
      x,
      y,
      curves,
      waysFrom,
      label: isWorld ? byPeople.slice(0, NAMED) : byPeople,
    };
  }, [tables, view, isWorld, isGroup]);
  // One country has nobody of the selection to stand beside, so its ways are there at once.
  const rest = own ?? (view.rows.length === 1 ? view.rows[0].row : null);
  const arms = useMemo(() => ({ of: waysFrom, rest }), [waysFrom, rest]);

  return (
    <Columns>
      <Scatter
        rows={view.rows}
        subject="country"
        name={countryName}
        x={x}
        y={y}
        label={label}
        only={isCharted ? CHARTED : undefined}
        world={behind}
        curves={curves}
        arms={arms}
        own={own}
        open={open.country}
      />
      <DataTable
        rows={view.rows}
        columns={columns}
        sort={{ key: "population" }}
        subject="country"
        other
        first={firstRows(view.scope, view.rows.length)}
        own={own}
        remove={remove}
      />
    </Columns>
  );
}

/** Who lives on some land, and where */
function peopleOn(
  { pops, locations }: Pick<Tables, "pops" | "locations">,
  land: readonly number[],
) {
  const inside = new Set(land);
  const isIn = (location: number) => inside.has(location);
  return { types: popGroups(pops, "kind", isIn), settlements: settlementsOf(locations, isIn) };
}

/** Where the people of the scope live and what they are, or those of the countries that a drag left */
function Places({ tables, view }: { tables: PopulationTables; view: View }) {
  const narrowed = useNarrowed("country");
  const { locations, countries } = tables;
  const isWorld = view.scope.kind === "world";
  const left = narrowed?.rows.size;
  const of = ofSubjects("country", left);

  const land = useMemo(
    () => ownedLand(locations, view.scope.mask, narrowed?.rows ?? null),
    [locations, view, narrowed],
  );
  const { types, settlements } = useMemo(() => peopleOn(tables, land), [tables, land]);
  const places = useMemo(() => land.map((row) => ({ row })), [land]);
  // What the world has stands beside a selection's share.
  const world = useMemo(() => {
    if (isWorld) return null;
    return peopleOn(tables, ownedLand(tables.locations, null, null));
  }, [tables, isWorld]);

  const placeColumns = useMemo(
    (): Column<{ row: number }>[] => [
      {
        key: "name",
        head: "Locations",
        of,
        form: "text",
        w: 1,
        value: ({ row }) => locations.names[row],
        cell: ({ row }) => (
          <>
            <LocationName name={locations.names[row]} row={row} />
            <Quiet>{LOCATION_RANKS[locations.rank[row]]?.toLowerCase()}</Quiet>
          </>
        ),
      },
      // The longer title of a narrowed table needs its room on a phone.
      ownerColumn(countries, locations, of ? 2 : 1),
      {
        key: "population",
        head: "Population",
        form: "people",
        w: 1,
        value: ({ row }) => locations.people[row],
        bar: false,
      },
      {
        key: "free",
        head: "Available peasants",
        form: "people",
        w: 1,
        value: ({ row }) => known(locations.freePeasants[row]),
      },
      {
        key: "perWorker",
        head: "Tax base per 1M at work",
        form: "perMillion",
        w: 3,
        value: ({ row }) => perMillion(locations.tax[row], locations.working[row]),
        floor: { under: ({ row }) => locations.working[row] < 1000, from: "1,000 at work" },
      },
    ],
    [locations, countries, of],
  );

  const people = land.reduce((sum, row) => sum + locations.people[row], 0);
  const ofWhole = shareHead(view.scope, left);
  const shares = <R extends { row: number; people: number }>(
    all: readonly R[] | undefined,
  ): Column<R>[] => {
    const total = all?.reduce((sum, row) => sum + row.people, 0) ?? 1;
    const inWorld = new Map(all?.map((row) => [row.row, row.people / total]));
    return [
      { key: "people", head: "People", form: "people", w: 1, value: (row) => row.people },
      {
        key: "share",
        head: ofWhole,
        form: "percent",
        w: 1,
        value: (row) => row.people / people,
      },
      ...(all
        ? [
            {
              key: "world",
              head: "World",
              form: "percent" as const,
              w: 2 as const,
              value: (row: R) => inWorld.get(row.row) ?? 0,
            },
          ]
        : []),
    ];
  };

  return (
    <Columns>
      <DataTable
        rows={places}
        columns={placeColumns}
        sort={{ key: "free" }}
        subject="location"
        first={5}
      />
      <div className="grid gap-y-[22px]">
        <DataTable
          rows={types}
          columns={[
            {
              key: "name",
              head: "Pop types",
              of,
              form: "text",
              w: 1,
              value: (row) => POP_TYPES[row.row],
            },
            ...shares(world?.types),
            {
              key: "literacy",
              head: "Literacy",
              form: "percent",
              w: world ? 3 : 2,
              value: (row) => row.literate / row.people,
            },
          ]}
          sort={{ key: "people" }}
        />
        <DataTable
          rows={settlements}
          columns={[
            {
              key: "name",
              head: "Settlements",
              of,
              form: "text",
              w: 1,
              value: (row) => LOCATION_RANKS[row.row],
            },
            ...shares(world?.settlements),
            {
              key: "locations",
              head: "Locations",
              form: "count",
              w: world ? 3 : 2,
              value: (row) => row.locations,
            },
          ]}
          sort={{ key: "people" }}
        />
      </div>
    </Columns>
  );
}

function WorldRecord({
  records,
  people,
}: {
  records: Tables["records"];
  people: number;
}): ReactNode {
  const { worldPeople, worldLastYear } = records;
  const { at, lines } = useMemo(
    () => ({
      at: Array.from(worldPeople, (_, i) =>
        startOfYear(worldLastYear - worldPeople.length + 1 + i),
      ),
      lines: [{ name: "World population", values: Array.from(worldPeople) }],
    }),
    [worldPeople, worldLastYear],
  );
  if (at.length < 2) return null;
  const last = figure(worldPeople[worldPeople.length - 1], "people");
  const owned = figure(people, "people");
  return (
    <Section
      title="World population"
      wide
      help={last === owned ? undefined : "Includes countries without land."}
    >
      <Series at={at} lines={lines} form="people" />
    </Section>
  );
}

/** The great powers of the save's date, or the largest countries of a selection, by the save's own record */
function CountryRecords({
  tables: { countries, records },
  view,
}: {
  tables: PopulationTables;
  view: View;
}): ReactNode {
  const open = useOpen();
  const own = useOwnCountry(countries, view.scope);
  const isWorld = view.scope.kind === "world";
  const { years, lines, cut } = useMemo(() => {
    const rank = (c: Country) => countries.greatPowerRank[c.row];
    const kept = isWorld
      ? view.rows.filter((c) => rank(c) >= 1 && rank(c) <= NAMED).sort((a, b) => rank(a) - rank(b))
      : view.rows.filter((c) => c.whole).sort((a, b) => b.people - a.people);
    const drawn = kept.slice(0, NAMED);
    const years = recordedYears(
      records,
      drawn.map(({ row }) => row),
    );
    return {
      years,
      cut: kept.length > drawn.length,
      lines: drawn.map((c) => ({
        ...countryHead(c, open),
        values: years.map((year) => recordIn(records, "people", c.row, year)),
        strong: c.row === own,
      })),
    };
  }, [countries, records, view, own, isWorld, open]);
  const at = useMemo(() => years.map(startOfYear), [years]);
  if (at.length < 2) return null;
  const mark = middleDecade(lines);
  const who = isWorld
    ? "Population of the great powers since"
    : cut
      ? `Population of the ${NAMED} largest since`
      : "Population since";
  return (
    <Section title={`${who} ${years[0]}`} wide unit="Log scale">
      <Multiples at={at} lines={lines} form="people" log tall={72} mark={mark} top={4} />
    </Section>
  );
}
