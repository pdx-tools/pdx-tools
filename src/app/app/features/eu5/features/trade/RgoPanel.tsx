import { useCallback, useMemo } from "react";
import { BreakdownHistory } from "../../history/BreakdownHistory";
import { ModeHistory } from "../../history/ModeHistory";
import { DataTable } from "@/components/panel/DataTable";
import { Columns, Panel } from "@/components/panel/Panel";
import { Scatter } from "@/components/panel/Scatter";
import { median } from "@/components/panel/scale";
import { useNarrowed, useSet } from "@/components/panel/set";
import {
  countOf,
  countryColumn,
  firstRows,
  goodColumn,
  goodText,
  locationColumn,
  ofSubjects,
  ownerColumn,
  PanelWaiting,
  PEOPLE_FLOOR,
  countsOf,
  SMALL,
  useOpen,
  useOwnCountry,
  useRemoveCountry,
} from "../../panel";
import type { Column } from "@/components/panel/DataTable";
import type { Axis } from "@/components/panel/scale";
import { byCountry, landOf, NONE, rowsIn, showsWorld, worldScope } from "../../tables";
import type { Scope, Tables } from "../../tables";
import { inTurn, leaders } from "./figures";
import type { TradeModel, TradeTables } from "./figures";
import { share, useTrade } from "./parts";

/** The rate of a country is its RGO levels per this many people. */
const PER = 1e5;
/** So few countries all have a name in the chart. */
const NAMED = 30;

interface Digger {
  row: number;
  levels: number;
  people: number;
  /** With a raw material */
  locations: number;
}
interface Material {
  row: number;
  levels: number;
  locations: number;
}

/** The locations in the scope that have an owner and a raw material, by row */
const digging = ({ locations }: Pick<TradeTables, "locations">, scope: Scope) =>
  rowsIn(scope).filter(
    (row) => locations.rawMaterial[row] !== NONE && locations.owner[row] !== NONE,
  );

/** The countries that dig at `places` in the world, or all with land in a filter. `places` are those in the scope. */
function diggersOf(
  tables: Pick<Tables, "countries" | "locations">,
  scope: Scope,
  places: Uint32Array,
): Digger[] {
  const land = landOf(tables, scope);
  const count = new Uint32Array(land.rgo.length);
  for (const row of places) count[tables.locations.owner[row]] += 1;
  return Array.from(count, (locations, row): Digger => ({
    row,
    levels: land.rgo[row],
    people: land.people[row],
    locations,
  })).filter(
    ({ row, locations }) => (scope.kind === "world" ? locations : land.locations[row]) > 0,
  );
}

function materialsOf(
  { locations }: Pick<TradeTables, "locations">,
  rows: ArrayLike<number>,
): Material[] {
  const materials = new Map<number, Material>();
  for (const location of Array.from(rows)) {
    const row = locations.rawMaterial[location];
    const material = materials.get(row) ?? { row, levels: 0, locations: 0 };
    material.levels += locations.rgoLevel[location];
    material.locations += 1;
    materials.set(row, material);
  }
  return [...materials.values()];
}

/** Who digs most, who digs much for its people, and what */
export function RgoPanel() {
  const model = useTrade();
  if (!model) return <PanelWaiting name="RGO level" title="Countries" />;
  return <Rgo model={model} />;
}

const levelsPer = ({ levels, people }: Digger) => share(levels * PER, people);
const across: Axis<Digger> = {
  label: "Population",
  noun: "people",
  form: "people",
  log: true,
  min: PEOPLE_FLOOR,
  value: ({ people }) => people,
};
const up: Axis<Digger> = {
  label: "RGO levels per 100K people",
  short: "RGO levels per 100K",
  form: "amount",
  value: levelsPer,
};
function Rgo({ model }: { model: TradeModel }) {
  useSet("country", "rgo");
  const open = useOpen();
  const own = useOwnCountry(model.tables.countries, model.scope);
  const remove = useRemoveCountry(model.scope);
  const { tables, scope } = model;
  const { countries, locations } = tables;
  const places = useMemo(() => digging(tables, scope), [tables, scope]);
  const diggers = useMemo(() => diggersOf(tables, scope, places), [tables, scope, places]);
  const everywhere = useMemo(() => {
    if (scope.kind === "world") return diggers;
    const world = worldScope(tables.locations);
    return diggersOf(tables, world, digging(tables, world));
  }, [tables, scope, diggers]);
  const columns = useMemo(
    (): Column<Digger>[] => [
      countryColumn(countries, { head: "Countries" }),
      {
        key: "levels",
        head: "RGO levels",
        form: "count",
        w: 1,
        value: ({ levels }) => levels,
        sum: "add",
        bar: false,
      },
      {
        key: "per",
        head: "Per 100K",
        form: "amount",
        w: 1,
        value: levelsPer,
        sum: { of: ({ levels }) => levels * PER, per: ({ people }) => people },
        floor: SMALL,
      },
      {
        key: "people",
        head: "Population",
        form: "people",
        w: 2,
        value: ({ people }) => people,
        sum: "add",
      },
      {
        key: "locations",
        head: "Locations",
        form: "count",
        w: 3,
        value: ({ locations }) => locations,
        sum: "add",
      },
    ],
    [countries],
  );
  const average = useMemo(() => {
    const levels = everywhere.reduce((sum, digger) => sum + digger.levels, 0);
    const people = everywhere.reduce((sum, digger) => sum + digger.people, 0);
    return { value: (levels * PER) / (people || 1), label: "World average" };
  }, [everywhere]);
  const nameOf = useCallback(({ row }: Digger) => countries.refs[row].country.name, [countries]);
  const label = useMemo(
    () =>
      diggers.length <= NAMED
        ? leaders(diggers, NAMED, ({ levels }) => levels)
        : inTurn(
            leaders(diggers, 6, ({ levels }) => levels),
            leaders(diggers, 6, (d) => (d.people >= PEOPLE_FLOOR ? levelsPer(d) : null)),
          ),
    [diggers],
  );
  const levels = useMemo(
    () => Array.from(places, (row) => locations.rgoLevel[row]),
    [places, locations],
  );

  // Said only where some owned land has none
  const isPart = useMemo(
    () =>
      rowsIn(scope).some(
        (row) => locations.owner[row] !== NONE && locations.rawMaterial[row] === NONE,
      ),
    [scope, locations],
  );

  return (
    <Panel
      name="RGO level"
      scope={isPart && `${countOf("location", places.length)} with a raw material`}
      totals={[
        {
          label: "levels",
          value: levels.reduce((sum, level) => sum + level, 0),
          form: "count",
        },
        {
          label: "median per location",
          value: levels.length > 0 ? median(levels) : null,
          form: "count",
        },
        ...countsOf(scope, diggers.length),
      ]}
    >
      <Columns>
        <Scatter
          rows={diggers}
          subject="country"
          name={nameOf}
          x={across}
          y={up}
          reference={average}
          label={label}
          world={showsWorld(scope) ? undefined : everywhere}
          own={own}
          open={open.country}
        />
        <DataTable
          rows={diggers}
          columns={columns}
          sort={{ key: "levels" }}
          subject="country"
          other
          first={firstRows(scope, diggers.length)}
          own={own}
          remove={remove}
        />
      </Columns>
      <Dug tables={tables} places={places} />
      <ModeHistory mode="rgoLevel" scope={scope} countries={countries} />
      {(scope.kind === "world" || (byCountry(scope) && scope.countries.length === 1)) && (
        <BreakdownHistory
          dimension="material"
          countryId={byCountry(scope) ? countries.id[scope.countries[0]] : undefined}
          goods={tables.trade.goods}
        />
      )}
    </Panel>
  );
}

/** What is dug and where, by the countries that a drag left */
function Dug({ tables, places }: { tables: TradeTables; places: Uint32Array }) {
  const narrowed = useNarrowed("country");
  const { locations, countries, trade } = tables;
  const { materials, land, materialColumns, landColumns } = useMemo(() => {
    const rows = narrowed
      ? places.filter((row) => narrowed.rows.has(locations.owner[row]))
      : places;
    const of = ofSubjects("country", narrowed?.rows.size);
    const materialColumns: Column<Material>[] = [
      goodColumn(trade, { head: "Raw materials", of }),
      {
        key: "levels",
        head: "RGO levels",
        form: "count",
        w: 1,
        value: ({ levels }) => levels,
        sum: "add",
      },
      {
        key: "per",
        head: "Per location",
        form: "amount",
        w: 1,
        value: ({ levels, locations }) => levels / locations,
        sum: { of: ({ levels }) => levels, per: ({ locations }) => locations },
      },
      {
        key: "locations",
        head: "Locations",
        form: "count",
        w: 2,
        value: ({ locations }) => locations,
        sum: "add",
      },
    ];
    const landColumns: Column<{ row: number }>[] = [
      locationColumn(locations, { head: "Locations", of }),
      ownerColumn(countries, locations, 2),
      goodText(trade, {
        key: "material",
        head: "Raw material",
        w: 1,
        of: ({ row }) => locations.rawMaterial[row],
      }),
      {
        key: "level",
        head: "RGO level",
        form: "count",
        w: 1,
        value: ({ row }) => locations.rgoLevel[row],
        bar: false,
      },
    ];
    return {
      materials: materialsOf(tables, rows),
      land: Array.from(rows, (row) => ({ row })),
      materialColumns,
      landColumns,
    };
  }, [tables, locations, countries, trade, places, narrowed]);

  return (
    <Columns>
      <DataTable rows={materials} columns={materialColumns} sort={{ key: "levels" }} other />
      <DataTable rows={land} columns={landColumns} sort={{ key: "level" }} first={5} />
    </Columns>
  );
}
