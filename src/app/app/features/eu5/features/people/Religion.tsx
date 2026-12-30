import { useMemo } from "react";
import { BreakdownHistory } from "../../history/BreakdownHistory";
import { DataTable } from "@/components/panel/DataTable";
import { Columns, Panel } from "@/components/panel/Panel";
import { Strip } from "@/components/panel/Strip";
import { Swatch } from "@/components/panel/names";
import { useNarrowed, useSet } from "@/components/panel/set";
import {
  countsOf,
  countryColumn,
  firstRows,
  PanelWaiting,
  shareHead,
  useOpen,
  useOwnCountry,
  useRemoveCountry,
} from "../../panel";
import type { Column } from "@/components/panel/DataTable";
import type { Axis } from "@/components/panel/scale";
import { byCountry, showsWorld, useScope, useTables, worldBehind } from "../../tables";
import type { ReligionRef } from "@/wasm/wasm_eu5";
import type { Scope, Tables } from "../../tables";
import { LINES, religionLines, religionsOf, viewOf } from "./figures";
import type { Country, Faith, ReligionFigures, View } from "./figures";
import { countryName } from "./parts";

type ReligionTables = Pick<Tables, "countries" | "locations" | "pops">;

/** The strip's countries, and those that "% state religion" sorts first, have this many people. */
const CHARTED = 1e5;
/** Names go to the countries with the most people of other faiths, outside the crowd near 100%. */
const NAMED = 6;
const CROWD = 0.75;

export function ReligionPanel() {
  useSet("country", "religion");
  const tables = useTables("countries", "locations", "pops");
  const scope = useScope();
  if (!tables || !scope) return <PanelWaiting name="Religion" title="Religions" />;
  return <Religion tables={tables} scope={scope} />;
}

function Religion({ tables, scope }: { tables: ReligionTables; scope: Scope }) {
  const view = useMemo(() => viewOf(tables, scope), [tables, scope]);
  const { faiths, religions } = useMemo(() => religionsOf(tables, view), [tables, view]);
  const own = useOwnCountry(tables.countries, view.scope);
  const refs = tables.pops.religions;
  const followers = religions.reduce((sum, r) => sum + r.ruled - r.underOthers, 0);
  return (
    <Panel
      name="Religion"
      totals={[
        {
          label: "follow their country’s religion",
          value: followers / view.people || 0,
          form: "percent",
        },
        ...countsOf(view.scope, view.rows.length),
      ]}
    >
      <Columns>
        <Religions
          religions={religions}
          refs={refs}
          view={view}
          own={own === null ? null : (faiths.get(own)?.state ?? null)}
        />
        <StateReligions tables={tables} view={view} own={own} faiths={faiths} />
      </Columns>
      <Countries countries={tables.countries} view={view} own={own} faiths={faiths} refs={refs} />
      {(view.scope.kind === "world" ||
        (byCountry(view.scope) && view.scope.countries.length === 1)) && (
        <BreakdownHistory
          dimension="religion"
          countryId={
            byCountry(view.scope) ? tables.countries.id[view.scope.countries[0]] : undefined
          }
          religions={refs}
        />
      )}
    </Panel>
  );
}

function Religions({
  religions,
  refs,
  view,
  own,
}: {
  religions: ReligionFigures[];
  refs: ReligionRef[];
  view: View;
  own: number | null;
}) {
  const columns: Column<ReligionFigures>[] = [
    {
      key: "name",
      head: "Religions",
      form: "text",
      w: 1,
      value: (r) => refs[r.row].name,
      cell: (r) => <ReligionName religion={refs[r.row]} />,
    },
    {
      key: "followers",
      head: "Followers",
      form: "people",
      w: 1,
      value: (r) => r.followers,
      sum: "add",
      bar: false,
    },
    {
      key: "share",
      head: shareHead(view.scope),
      form: "percent",
      w: 2,
      value: (r) => r.followers / view.people,
      sum: "add",
    },
    {
      key: "countries",
      head: "Countries",
      form: "count",
      w: 1,
      value: (r) => r.countries,
      sum: "add",
    },
    { key: "ruled", head: "People ruled", form: "people", w: 3, value: (r) => r.ruled, sum: "add" },
    {
      key: "underOthers",
      head: "Under other faiths",
      form: "people",
      w: 3,
      value: (r) => r.underOthers,
      sum: "add",
    },
  ];
  return (
    <DataTable
      rows={religions}
      columns={columns}
      sort={{ key: "followers" }}
      first={6}
      other
      own={own}
    />
  );
}

function ReligionName({ religion }: { religion: ReligionRef }) {
  return (
    <>
      <Swatch color={religion.colorHex} />
      <span className="min-w-0 truncate">{religion.name}</span>
    </>
  );
}

/** A country with a state religion, as a mark of the strip */
interface Ruler {
  row: number;
  name: string;
  state: ReligionRef;
  others: number;
  /** Of its people, those who follow the state religion */
  share: number;
}

const rulerName = (r: Ruler) => r.name;
const rulerState = (r: Ruler) => r.state;
const followersShare: Axis<Ruler> = {
  label: "Followers, % of country",
  short: "Followers",
  form: "percent",
  value: (r) => r.share,
};

/** Whose rulers are of another faith than their people */
function StateReligions({
  tables,
  view,
  own,
  faiths,
}: {
  tables: ReligionTables;
  view: View;
  own: number | null;
  faiths: ReadonlyMap<number, Faith>;
}) {
  const open = useOpen();
  const { rulers, chosen, lines, label } = useMemo(() => {
    const refs = tables.pops.religions;
    const rulersOf = (
      rows: readonly Country[],
      faiths: ReadonlyMap<number, Faith>,
      least: number,
    ) =>
      rows.flatMap((country): Ruler[] => {
        const faith = faiths.get(country.row);
        if (country.people < least || faith?.state == null || faith.others === null) return [];
        return [
          {
            row: country.row,
            name: countryName(country),
            state: refs[faith.state],
            others: faith.others,
            share: 1 - faith.others / country.people,
          },
        ];
      });
    const scope = worldBehind(tables.locations, view.scope);
    // What a filter leaves is drawn whatever its size.
    const own = rulersOf(view.rows, faiths, scope ? 1 : CHARTED);
    const most = (rulers: readonly Ruler[]) =>
      rulers.toSorted((a, b) => b.others - a.others).map(({ row }) => row);
    if (!scope)
      return {
        rulers: own,
        lines: religionLines(own),
        label: most(own.filter((r) => r.share <= CROWD)).slice(0, NAMED),
      };
    const world = viewOf(tables, scope);
    const chosen = new Set(view.rows.map(({ row }) => row));
    const behind = rulersOf(world.rows, religionsOf(tables, world).faiths, CHARTED);
    // A filter asks for its own religions, the most common first.
    const states = [...Map.groupBy(own, ({ state }) => state)]
      .sort(([, a], [, b]) => b.length - a.length)
      .map(([state]) => state);
    return {
      rulers: [
        ...own,
        ...behind.filter(({ row, state }) => !chosen.has(row) && states.includes(state)),
      ],
      chosen,
      lines: states.slice(0, LINES),
      label: most(own),
    };
  }, [tables, view, faiths]);

  return (
    <Strip
      rows={rulers}
      subject="country"
      chosen={chosen}
      of={view.rows.length}
      name={rulerName}
      group={rulerState}
      groupLabel="State religion"
      from="100K people"
      x={followersShare}
      lines={lines}
      rest={rulers.some((r) => !lines.includes(r.state)) ? "Other religions" : undefined}
      emblem={({ colorHex }) => <Swatch color={colorHex} />}
      own={own}
      label={label}
      open={open.country}
    />
  );
}

function Countries({
  countries,
  view,
  own,
  faiths,
  refs,
}: {
  countries: Tables["countries"];
  view: View;
  own: number | null;
  faiths: ReadonlyMap<number, Faith>;
  refs: ReligionRef[];
}) {
  const remove = useRemoveCountry(view.scope);
  const isWorld = showsWorld(view.scope);
  // What a drag over the strip asks for is whom those people follow.
  const narrowed = useNarrowed("country") !== null;

  const columns = useMemo((): Column<Country>[] => {
    const others = (c: Country) => faiths.get(c.row)?.others ?? null;
    const faithColumn = (
      key: "state" | "largestOther",
      head: string,
      w: Column<Country>["w"],
    ): Column<Country> => {
      const religion = (c: Country) => {
        const row = faiths.get(c.row)?.[key];
        return row == null ? null : refs[row];
      };
      return {
        key,
        head,
        form: "text",
        w,
        value: (c) => religion(c)?.name ?? null,
        cell: (c) => {
          const found = religion(c);
          return found && <ReligionName religion={found} />;
        },
      };
    };
    return [
      countryColumn(countries, { head: "Countries" }),
      faithColumn("state", "State religion", isWorld && narrowed ? 3 : 2),
      // The few rows of a selection name both faiths.
      faithColumn("largestOther", "Largest other", !isWorld || narrowed ? 2 : 3),
      {
        key: "others",
        head: "All other faiths",
        form: "people",
        w: isWorld ? 1 : 3,
        value: others,
        sum: { of: (c) => others(c) ?? 0 },
        bar: false,
      },
      {
        key: "share",
        head: "% state religion",
        form: "percent",
        w: isWorld ? 2 : 1,
        value: (c) => {
          const people = others(c);
          return people === null || !c.people ? null : 1 - people / c.people;
        },
        floor: { under: (c) => c.people < CHARTED, from: "100K people" },
        sum: {
          of: (c) => {
            const people = others(c);
            return people === null ? 0 : c.people - people;
          },
          per: (c) => (others(c) === null ? 0 : c.people),
        },
      },
      {
        key: "effective",
        head: "Eff. dev.",
        form: "amount",
        w: 4,
        value: (c) => view.land.effective[c.row],
        sum: "add",
      },
      {
        key: "population",
        head: "Population",
        form: "people",
        w: 4,
        value: (c) => c.people,
        sum: "add",
      },
    ];
  }, [countries, view, faiths, refs, isWorld, narrowed]);

  return (
    <DataTable
      rows={view.rows}
      columns={columns}
      sort={isWorld ? { key: "others" } : { key: "share", by: "ascending" }}
      subject="country"
      other
      total={!isWorld}
      first={firstRows(view.scope, view.rows.length)}
      own={own}
      remove={remove}
    />
  );
}
