import { useMemo } from "react";
import { dayNumber, startOfYear } from "@/lib/gameDate";
import { ModeHistory } from "../../history/ModeHistory";
import { DataTable } from "@/components/panel/DataTable";
import { ChartAndTable, Panel } from "@/components/panel/Panel";
import { Scatter } from "@/components/panel/Scatter";
import { useNarrowed, useSet } from "@/components/panel/set";
import {
  countsOf,
  countryColumn,
  firstRows,
  PanelWaiting,
  PEOPLE_FLOOR,
  SMALL,
  useOpen,
  useOwnCountry,
  useRemoveCountry,
} from "../../panel";
import type { Column } from "@/components/panel/DataTable";
import type { Axis } from "@/components/panel/scale";
import { useEu5Timeline } from "../../store";
import {
  GAME_START,
  landMoves,
  recordChange,
  recordedYears,
  showsWorld,
  useScope,
  useTables,
} from "../../tables";
import type { Scope, Tables } from "../../tables";
import { CausesOfChange } from "./CausesOfChange";
import { countriesBehind, viewOf } from "./figures";
import type { Country, View } from "./figures";
import { countryName } from "./parts";

type GrowthTables = Pick<Tables, "countries" | "locations" | "records" | "ownership">;

const YEARS = 10;
const NAMED = 10;

const x: Axis<Country> = {
  label: "Population",
  noun: "people",
  form: "people",
  log: true,
  min: PEOPLE_FLOOR,
  value: ({ people }) => people,
};

export function GrowthPanel() {
  useSet("country", "populationGrowth");
  const tables = useTables("countries", "locations", "records", "ownership");
  const scope = useScope();
  if (!tables || !scope) return <PanelWaiting name="Population growth" title="Countries" />;
  return <Growth tables={tables} scope={scope} />;
}

function Growth({ tables, scope }: { tables: GrowthTables; scope: Scope }) {
  const view = useMemo(() => viewOf(tables, scope), [tables, scope]);
  const natural = view.land.natural.reduce((a, b) => a + b, 0);
  return (
    <Panel
      name="Population growth"
      help="Last month’s pop growth annualized."
      totals={
        // The table of a selection has it as its Total.
        showsWorld(view.scope)
          ? [
              {
                label: "natural growth a year",
                value: natural / view.people || 0,
                form: "rate",
                signed: true,
              },
            ]
          : countsOf(view.scope, view.rows.length)
      }
    >
      <Countries tables={tables} view={view} />
      <ModeHistory mode="populationGrowth" scope={view.scope} countries={tables.countries} />
    </Panel>
  );
}

/** Where people are born and where they die, against the size of the country */
function Countries({ tables, view }: { tables: GrowthTables; view: View }) {
  const { countries, records } = tables;
  const { start } = useEu5Timeline();
  const open = useOpen();
  const own = useOwnCountry(countries, view.scope);
  const remove = useRemoveCountry(view.scope);
  const narrowed = useNarrowed("country");
  const isWorld = showsWorld(view.scope);
  const world = useMemo(() => countriesBehind(tables, view.scope), [tables, view]);

  const { columns, rate, label } = useMemo(() => {
    // Both ends are the save's yearly record, which can differ from the people on the land today.
    const last =
      recordedYears(
        records,
        view.rows.map(({ row }) => row),
      ).at(-1) ?? GAME_START;
    // A game younger than ten years compares with its start.
    const year = Math.max(last - YEARS, GAME_START);
    // Rebels have the record of the whole country that they rose in.
    const recorded = (c: Country) =>
      c.whole && countries.rebel[c.row] === 0
        ? recordChange(records, "people", c.row, year, last)
        : null;
    const change = (c: Country) => recorded(c)?.by ?? null;
    const then = (c: Country) => recorded(c)?.before ?? null;
    const ratio = (c: Country) => recorded(c)?.ratio ?? null;
    const people = (c: Country) => c.people;
    const rate = (c: Country) => (c.people ? c.natural / c.people : null);
    // The owners of a campaign that was updated can begin after that year.
    const moves =
      tables.ownership.location.length > 0 && start.year <= year
        ? landMoves(tables, Math.max(startOfYear(year), dayNumber(start)))
        : null;
    const columns: Column<Country>[] = [
      countryColumn(countries, {
        head: "Countries",
        help: moves ? undefined : `Change since ${year} includes land won and lost.`,
      }),
      {
        key: "rate",
        head: "Natural growth/yr",
        form: "rate",
        w: 1,
        value: rate,
        signed: true,
        floor: SMALL,
        sum: { of: (c) => c.natural, per: people },
      },
      {
        key: "natural",
        head: "In people",
        form: "people",
        w: 3,
        value: (c) => c.natural,
        signed: true,
        sum: "add",
      },
      {
        key: "change",
        head: `Change since ${year}`,
        form: "people",
        w: 2,
        value: change,
        signed: true,
        sum: "add",
      },
      // Most large changes are of land.
      ...(moves
        ? [
            {
              key: "locations",
              head: "Net locations",
              form: "count",
              w: 3,
              value: (c) =>
                c.whole ? moves.gained[c.row] - moves.lost[c.row] + moves.apart[c.row] : null,
              signed: true,
            } satisfies Column<Country>,
          ]
        : []),
      {
        key: "ratio",
        head: "In %",
        form: "percent",
        w: 3,
        value: ratio,
        signed: true,
        floor: SMALL,
        sum: { of: change, per: then },
      },
      { key: "population", head: "Population", form: "people", w: 1, value: people, sum: "add" },
    ];
    // The world's names go to the first of the table: where people die, or few are born.
    const label = view.rows
      .filter((c) => !isWorld || !SMALL.under(c))
      .sort((a, b) => (rate(a) ?? 0) - (rate(b) ?? 0))
      .map(({ row }) => row);
    return { columns, rate, label: isWorld ? label.slice(0, NAMED) : label };
  }, [tables, countries, records, start, view, isWorld]);
  const y = useMemo(
    (): Axis<Country> => ({
      label: "Natural growth a year",
      short: "Natural growth",
      form: "rate",
      signed: true,
      bounded: true,
      value: rate,
    }),
    [rate],
  );

  return (
    <ChartAndTable
      chart={
        <Scatter
          rows={view.rows}
          subject="country"
          name={countryName}
          x={x}
          y={y}
          label={label}
          world={world}
          own={own}
          open={open.country}
        />
      }
      table={
        <DataTable
          rows={view.rows}
          columns={columns}
          sort={{ key: "rate", by: isWorld ? "ascending" : "descending" }}
          subject="country"
          total={!isWorld || narrowed !== null}
          first={firstRows(view.scope, view.rows.length)}
          own={own}
          remove={remove}
        />
      }
      under={<CausesOfChange tables={tables} view={view} />}
    />
  );
}
