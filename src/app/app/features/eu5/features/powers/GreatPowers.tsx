import { useMemo } from "react";
import { pluralize } from "@/lib/format";
import { DataTable } from "@/components/panel/DataTable";
import { ChartAndTable, Panel } from "@/components/panel/Panel";
import { Scatter } from "@/components/panel/Scatter";
import { NameLink } from "@/components/panel/names";
import { axisFloor } from "@/components/panel/scale";
import { useSet } from "@/components/panel/set";
import {
  countsOf,
  PanelWaiting,
  PEOPLE_FLOOR,
  SMALL,
  useOpen,
  useOwnCountry,
  useRemoveCountry,
} from "../../panel";
import type { Column } from "@/components/panel/DataTable";
import type { Axis, Curves } from "@/components/panel/scale";
import { useEu5Engine, useEu5GroupSave, useEu5SelectionState } from "../../store";
import { byCountry, landOf, showsWorld, useTables, worldScope } from "../../tables";
import type { Scope, Tables } from "../../tables";
import { effectiveColumn, incomeColumn, nameColumn, peopleColumn, pointsColumn } from "./columns";
import { Courses } from "./Courses";
import { powersOf } from "./figures";
import type { Power } from "./figures";
import { Hegemons } from "./Hegemons";
import { RankHistory } from "./RankHistory";

/** With more countries than this, the chart has a background and starts above zero. */
const CROWD = 40;
const LOW_INCOME = 100;

const columnsOf = (countries: Tables["countries"], groupSave: boolean): Column<Power>[] => [
  nameColumn(countries),
  // Without points the ranks before the names keep the order.
  ...(countries.greatPowerPointsRecorded ? [pointsColumn(1)] : []),
  incomeColumn(1),
  // The persons of a group's save need the room of a figure.
  peopleColumn(groupSave ? 3 : 2),
  {
    key: "locations",
    head: "Locations",
    form: "count",
    w: groupSave ? 2 : 5,
    value: (r) => r.locations,
    sum: "add",
  },
  effectiveColumn(groupSave ? 4 : 3),
  {
    key: "perMillion",
    head: "Income per 1M",
    form: "perMillion",
    w: 4,
    value: (r) => r.perMillion,
    sum: { of: (r) => r.income, per: (r) => r.people / 1e6 },
    floor: SMALL,
  },
];

/** What each country has in markets or locations, and then the figures of all of it */
const localColumns = (countries: Tables["countries"]): Column<Power>[] => [
  nameColumn(countries),
  peopleColumn(1),
  effectiveColumn(3),
  {
    key: "nationalIncome",
    head: "National income",
    form: "amount",
    w: 1,
    value: (r) => r.nationalIncome,
  },
  ...(countries.greatPowerPointsRecorded
    ? [{ ...pointsColumn(3), head: "National GP points" }]
    : []),
  {
    key: "locations",
    head: "Locations",
    form: "count",
    w: 4,
    value: (r) => r.locations,
    sum: "add",
  },
];

const curves: Curves<Power> = {
  label: "Ducats per 1M capita",
  form: "perMillion",
  value: (r) => r.perMillion,
  y: (value, people) => (value * people) / 1e6,
};

const total = (rows: readonly Power[], value: (row: Power) => number | null) =>
  rows.reduce<number | null>((sum, row) => {
    const add = value(row);
    return sum === null || add === null ? null : sum + add;
  }, 0);

/** Who is strongest, and who is rich for its size: the world's countries, or a selection of them */
export function GreatPowers({ scope }: { scope: Scope }) {
  useSet("country", "great powers");
  const tables = useTables("countries", "locations", "hegemons");
  return tables ? (
    <Powers tables={tables} scope={scope} />
  ) : (
    <PanelWaiting name="Great powers" title="Countries" />
  );
}

function Powers({
  tables,
  scope,
}: {
  tables: Pick<Tables, "countries" | "locations" | "hegemons">;
  scope: Scope;
}) {
  const { countries, hegemons } = tables;
  const engine = useEu5Engine();
  const groupSave = useEu5GroupSave();
  const ownRow = useOwnCountry(countries, scope);
  const remove = useRemoveCountry(scope);
  const selection = useEu5SelectionState();
  const open = useOpen();
  const isWorld = showsWorld(scope);
  const isLocal = scope.kind !== "world" && !byCountry(scope);
  // The world without a market or a location is a list by people, and not of powers.
  const isPowers = isWorld && !isLocal;

  const { world, rows, own } = useMemo(() => {
    const { countries } = tables;
    const everywhere = worldScope(tables.locations);
    const world = powersOf(countries, landOf(tables, everywhere), everywhere);
    const rows = scope.kind === "world" ? world : powersOf(countries, landOf(tables, scope), scope);
    return { world, rows, own: rows.find((r) => r.row === ownRow) ?? null };
  }, [tables, scope, ownRow]);

  const leaders = useMemo(() => {
    const shown = new Set(rows.map(({ row }) => row));
    return hegemons.filter(({ country }) => shown.has(country));
  }, [hegemons, rows]);
  const columns = useMemo(
    () => (isLocal ? localColumns(countries) : columnsOf(countries, groupSave)),
    [countries, groupSave, isLocal],
  );
  const behind = isWorld ? undefined : world;
  const chart = useMemo(
    () => chartOf(rows, own, groupSave, behind !== undefined),
    [rows, own, groupSave, behind],
  );

  const counted = isPowers ? rows.filter((r) => r.isGreatPower) : rows;
  const share = (value: (row: Power) => number | null) => {
    const part = total(counted, value);
    const whole = total(world, value);
    return part === null || !whole ? null : part / whole;
  };
  const players = groupSave && isWorld ? rows.filter((r) => r.player !== "").length : 0;

  return (
    <Panel
      name={isPowers ? "Great powers" : (selection?.scopeDisplayName ?? "Countries")}
      help={isPowers && "The top ten countries by great power points."}
      scope={
        players > 0 && (
          <NameLink onOpen={() => void engine.commands.selectPlayers()}>
            {pluralize("player", players)}
          </NameLink>
        )
      }
      totals={[
        { label: "of world income", value: share((r) => r.income), form: "percent" as const },
        { label: "of world population", value: share((r) => r.people), form: "percent" as const },
        ...countsOf(scope, rows.length),
      ].filter(({ value }) => value !== null)}
    >
      <ChartAndTable
        lead={!isLocal && <Courses rows={rows} own={ownRow} of={isWorld ? "world" : "selection"} />}
        chart={
          <Scatter
            rows={rows}
            subject="country"
            name={nameOf}
            {...chart}
            world={behind}
            curves={curves}
            own={own?.row}
            open={open.country}
            missing="partly selected"
          />
        }
        table={
          <DataTable
            rows={rows}
            columns={columns}
            sort={{ key: isLocal ? "people" : "points" }}
            subject="country"
            other
            own={own?.row}
            steady={!isLocal}
            remove={remove}
          />
        }
        after={
          (isWorld || byCountry(scope)) && (
            <RankHistory
              countries={countries}
              powers={rows}
              own={own?.row ?? null}
              isWorld={isWorld}
            />
          )
        }
        under={<Hegemons hegemons={leaders} countries={countries} own={own?.row ?? null} />}
      />
    </Panel>
  );
}

const nameOf = (r: Power) => r.name;

/** What stands out of the crowd: great powers, players and the own country, or all of a selection */
function chartOf(
  rows: readonly Power[],
  own: Power | null,
  groupSave: boolean,
  isSelection: boolean,
) {
  const isCrowd = !isSelection && rows.length > CROWD;
  const isLarge = isCrowd || isSelection;
  const isMain = (r: Power) => r.isGreatPower || (groupSave && r.player !== "") || r === own;
  const main = isCrowd ? rows.filter(isMain) : rows;
  // The axes begin low enough for each country that the key names.
  const least = (value: (r: Power) => number | null) =>
    Math.min(...[...(isCrowd ? main : []), ...(own ? [own] : [])].map((r) => value(r) || Infinity));
  const richest = main.reduce((most, r) => Math.max(most, r.income ?? 0), 0);
  // A computer's country takes no place from a player's name.
  const names = [
    ...main.filter((r) => r.player !== ""),
    ...main.filter((r) => r.player === ""),
    ...(isCrowd ? rows.filter((r) => !isMain(r) && (r.income ?? 0) > richest) : []),
  ];
  const x: Axis<Power> = {
    label: "Population",
    noun: "people",
    form: "people",
    log: true,
    value: (r) => r.people,
    min: isLarge
      ? axisFloor(
          PEOPLE_FLOOR,
          least((r) => r.people),
        )
      : undefined,
  };
  const y: Axis<Power> = {
    label: "Income last month",
    short: "Income",
    unit: "ducats",
    form: "amount",
    log: true,
    value: (r) => r.income,
    min: isLarge
      ? axisFloor(
          LOW_INCOME,
          least((r) => Math.max(0, r.income ?? 0)),
        )
      : undefined,
  };
  return {
    x,
    y,
    label: names.map(({ row }) => row),
    keys: isCrowd
      ? [{ label: groupSave ? "Great powers, players" : "Great powers", has: isMain }]
      : undefined,
    pale: isCrowd ? (r: Power) => !isMain(r) : undefined,
  };
}
