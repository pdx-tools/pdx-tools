import { useMemo } from "react";
import { dayNumber, startOfYear } from "@/features/timeline/date";
import {
  ChartAndTable,
  countryColumn,
  DataTable,
  firstRows,
  Panel,
  PanelWaiting,
  Scatter,
  SMALL,
  useNarrowed,
  useOpen,
  useOwnCountry,
  useRemoveCountry,
  useSet,
} from "../../panel";
import type { Axis, Column } from "../../panel";
import { useEu5Timeline } from "../../store";
import {
  GAME_START,
  landMoves,
  recordChange,
  recordedYears,
  useScope,
  useTables,
} from "../../tables";
import type { Scope, Tables } from "../../tables";
import { CausesOfChange } from "./CausesOfChange";
import { viewOf } from "./figures";
import type { Country, View } from "./figures";
import { countryName, viewLine } from "./parts";

type GrowthTables = Pick<Tables, "countries" | "locations" | "records" | "ownership">;

const YEARS = 10;
/** In the world, the change of a country that had fewer people is large by a village or two. */
const CHARTED = 2.5e5;
const NAMED = 10;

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
      help="Births less deaths: last month’s, times twelve."
      scope={viewLine(view)}
      totals={
        // The table of a selection has it as its Total.
        view.scope.kind === "world"
          ? [
              {
                label: "natural growth a year",
                value: natural / view.people || 0,
                form: "rate",
                signed: true,
              },
            ]
          : []
      }
    >
      <Countries tables={tables} view={view} />
    </Panel>
  );
}

/** Whether a gain or a loss is ordinary, or something happened */
function Countries({ tables, view }: { tables: GrowthTables; view: View }) {
  const { countries, records } = tables;
  const { start } = useEu5Timeline();
  const open = useOpen();
  const own = useOwnCountry(countries, view.scope);
  const remove = useRemoveCountry(countries, view.scope);
  const narrowed = useNarrowed("country");
  const isWorld = view.scope.kind === "world";
  const isPlayers = view.scope.kind === "players";

  const { columns, x, y, label } = useMemo(() => {
    // Both ends are the save's yearly record, which can differ from the people on the land today.
    const last =
      recordedYears(
        records,
        view.rows.map(({ row }) => row),
      ).at(-1) ?? GAME_START;
    // A game younger than ten years compares with its start.
    const year = Math.max(last - YEARS, GAME_START);
    const { natural } = view.land;
    // Rebels have the record of the whole country that they rose in.
    const recorded = (c: Country) =>
      c.whole && countries.rebel[c.row] === 0
        ? recordChange(records, "people", c.row, year, last)
        : null;
    const change = (c: Country) => recorded(c)?.by ?? null;
    const then = (c: Country) => recorded(c)?.before ?? null;
    const ratio = (c: Country) => recorded(c)?.ratio ?? null;
    const people = (c: Country) => c.people;
    // The owners of a campaign that was updated can begin after that year.
    const moves =
      tables.ownership.location.length > 0 && start.year <= year
        ? landMoves(tables, Math.max(startOfYear(year), dayNumber(start)))
        : null;
    const columns: Column<Country>[] = [
      countryColumn(countries, {
        head: "Countries",
        unit: "people",
        help: `The yearly record also counts the workers in buildings abroad.${moves ? "" : " Land won and lost counts too."}`,
      }),
      {
        key: "change",
        head: `Since ${year}`,
        form: "people",
        w: 1,
        value: change,
        signed: true,
        sum: "add",
      },
      // Most large changes are of land.
      ...(moves
        ? [
            {
              key: "locations",
              head: "Change in land",
              form: "count",
              w: 1,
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
        w: moves ? 3 : 2,
        value: ratio,
        signed: true,
        floor: SMALL,
        sum: { of: change, per: then },
      },
      {
        key: "rate",
        head: "Natural a year",
        form: "rate",
        w: moves ? 2 : 1,
        value: (c) => (c.people ? natural[c.row] / c.people : null),
        signed: true,
        floor: SMALL,
        sum: { of: (c) => natural[c.row], per: people },
      },
      {
        key: "natural",
        head: "Natural change a year",
        form: "people",
        w: 3,
        value: (c) => natural[c.row],
        signed: true,
        sum: "add",
      },
      { key: "population", head: "Population", form: "people", w: 3, value: people, sum: "add" },
    ];
    const x: Axis<Country> = {
      label: `People in ${year}`,
      form: "people",
      log: true,
      min: isWorld ? CHARTED : undefined,
      // A new country that is as small as those left out is none that a reader misses.
      value: (c) => then(c) ?? (isWorld && c.people < CHARTED ? 0 : null),
    };
    const y: Axis<Country> = {
      label: `Change since ${year}`,
      short: "Change",
      form: "percent",
      signed: true,
      value: (c) => ratio(c) ?? (isWorld && c.people < CHARTED ? 0 : null),
    };
    const largest = view.rows
      .toSorted((a, b) => Math.abs(change(b) ?? 0) - Math.abs(change(a) ?? 0))
      .map(({ row }) => row);
    return { columns, x, y, label: isWorld ? largest.slice(0, NAMED) : largest };
  }, [tables, countries, records, start, view, isWorld]);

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
          missing={isWorld ? "newer" : "newer or selected in part"}
          own={own}
          open={open.country}
        />
      }
      table={
        <DataTable
          rows={view.rows}
          columns={columns}
          // Players stand in the order of the chart. The world needs its large changes first.
          sort={isPlayers ? { key: "ratio", by: "descending" } : { key: "change" }}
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
